<?php
declare(strict_types=1);
function vendor(string $provider, array $config, string|array|null $proxy, string $model = '', array $prompt = [], array $history = [], string $pageToken = '', array $options = []): array {
    if (!is_array($proxy) && !function_exists('curl_init')) return ['status'=>'runtime'];
    if (!providerReady($config)) return ['status'=>'unconfigured'];
    $chatApi = in_array($provider, ['groq', 'xai'], true);
    $chat = $model !== '';
    if ($chatApi) {
        $base = $provider === 'xai' ? 'https://api.x.ai/v1/' : 'https://api.groq.com/openai/v1/';
        $url = $base . ($chat ? 'chat/completions' : 'models');
        $headers = ['Authorization: Bearer ' . $config['key']];
        $payload = ['model'=>$model, 'temperature'=>0.1, 'max_completion_tokens'=>min((int)($options['max_output_cap']??4096),(int)($options['max_output']??$config['max_output']??1400)), 'messages'=>[
            ['role'=>'system','content'=>$prompt[0] ?? ''], ...$history, ['role'=>'user','content'=>$prompt[1] ?? ''],
        ]];
    } else {
        $url = 'https://generativelanguage.googleapis.com/v1beta/models' .
            ($chat ? '/' . rawurlencode($model) . ':generateContent' : '?pageSize=1000' . ($pageToken !== '' ? '&pageToken='.rawurlencode($pageToken) : ''));
        $headers = ['x-goog-api-key: ' . $config['key']];
        $turns = array_map(static fn(array $turn): array => [
            'role'=>$turn['role'] === 'assistant' ? 'model' : 'user',
            'parts'=>[['text'=>$turn['content']]],
        ], $history);
        $payload = ['systemInstruction'=>['parts'=>[['text'=>$prompt[0] ?? '']]],
            'contents'=>[...$turns,['role'=>'user','parts'=>[['text'=>$prompt[1] ?? '']]]],
            'generationConfig'=>['temperature'=>0.2,'maxOutputTokens'=>min((int)($options['max_output_cap']??4096),(int)($options['max_output']??$config['max_output']??1400))]];
        if (!empty($options['json'])) $payload['generationConfig']['responseMimeType']='application/json';
    }
    $headers[]='Content-Type: application/json';
    $body = $chat ? json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR) : '';
    if (is_array($proxy)) {
        if (!function_exists('hostTransport')) require_once __DIR__.'/transport.php';
        $host = $proxy['config'] ?? [];
        $request = ['url'=>$url,'method'=>$chat?'POST':'GET','headers'=>$headers,'body'=>$body,'timeout'=>(int)($options['timeout']??($chat?12:8)),'max_response'=>(int)($options['max_response']??524288)];
        if (!empty($proxy['relay'])) {
            $response = relayTransport($request, $host);
        } else {
            $request['profile'] = $proxy['uri'] ?? '';
            $response = hostTransport($request, $host);
        }
        if (isset($response['error'])) return ['status'=>'unavailable','transport_error'=>$response['error']];
        return parseVendorResponse($provider,$config,$chat,$response['http_code']??0,$response['body']??'');
    }
    $curl = curl_init($url);
    $response = '';
    curl_setopt_array($curl, [
        CURLOPT_HTTPHEADER=>$headers, CURLOPT_FOLLOWLOCATION=>false,
        CURLOPT_CONNECTTIMEOUT=>4, CURLOPT_TIMEOUT=>(int)($options['timeout']??($chat?12:8)),
        CURLOPT_SSL_VERIFYPEER=>true, CURLOPT_SSL_VERIFYHOST=>2,
        CURLOPT_PROXY=>$proxy ?? '', CURLOPT_NOPROXY=>$proxy === null ? '*' : '',
        CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,
        CURLOPT_WRITEFUNCTION=>static function ($curl, string $chunk) use (&$response): int {
            if (strlen($response) + strlen($chunk) > (int)($options['max_response']??524288)) return 0;
            $response .= $chunk;
            return strlen($chunk);
        },
    ]);
    if ($chat) {
        curl_setopt($curl, CURLOPT_POST, true);
        curl_setopt($curl, CURLOPT_POSTFIELDS, $body);
    }
    $ok = curl_exec($curl);
    $code = curl_getinfo($curl, CURLINFO_HTTP_CODE);
    curl_close($curl);
    if (!$ok) {
        $fallback = vendorRelayFallback($provider, $config, $url, $chat, $headers, $body, $options);
        return $fallback ?? ['status'=>'unavailable'];
    }
    $parsed = parseVendorResponse($provider,$config,$chat,$code,$response);
    if (($parsed['status'] ?? '') === 'forbidden') {
        $fallback = vendorRelayFallback($provider, $config, $url, $chat, $headers, $body, $options);
        if ($fallback !== null) return $fallback;
    }
    return $parsed;
}

function vendorRelayFallback(string $provider, array $config, string $url, bool $chat, array $headers, string $body, array $options = []): ?array {
    if (empty($config['relay_url']) || empty($config['relay_secret'])) return null;
    if (!function_exists('relayTransport')) require_once __DIR__.'/transport.php';
    $response = relayTransport(['url'=>$url,'method'=>$chat?'POST':'GET','headers'=>$headers,'body'=>$body,'timeout'=>(int)($options['timeout']??($chat?12:8))], $config);
    if (isset($response['error'])) return ['status'=>'unavailable','transport_error'=>$response['error']];
    return parseVendorResponse($provider,$config,$chat,$response['http_code']??0,$response['body']??'');
}

function parseVendorResponse(string $provider, array $config, bool $chat, int $code, string $response): array {
    $chatApi=in_array($provider,['groq','xai'],true);
    if ($code === 401 || $code === 403) return ['status'=>'forbidden','http_code'=>$code];
    if ($code === 429) return ['status'=>'rate','http_code'=>$code];
    if ($code < 200 || $code >= 300) return ['status'=>$code >= 500 ? 'unavailable' : 'rejected','http_code'=>$code];
    $data = json_decode($response, true);
    if (!is_array($data)) return ['status'=>'unavailable'];
    if ($chat) {
        $answer = $data['choices'][0]['message']['content'] ?? '';
        if (!$chatApi) {
            $answer = '';
            foreach (($data['candidates'][0]['content']['parts'] ?? []) as $part) {
                if (!($part['thought'] ?? false) && is_string($part['text'] ?? null)) $answer .= $part['text'];
            }
        }
        return is_string($answer) && trim($answer) !== '' ? ['status'=>'ok','answer'=>$answer] : ['status'=>'incomplete'];
    }
    $found = [];
    foreach (($chatApi ? ($data['data'] ?? []) : ($data['models'] ?? [])) as $item) {
        if ($chatApi) {
            if (($item['active'] ?? true) && is_string($item['id'] ?? null)) $found[] = $item['id'];
        } elseif (is_string($item['name'] ?? null) && in_array('generateContent', $item['supportedGenerationMethods'] ?? [], true)) {
            $found[] = preg_replace('/^models\//','',$item['name']);
        }
    }
    $found = array_values(array_unique(array_filter($found, static fn($id)=>is_string($id) && preg_match('~^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$~D',$id))));
    $models = !empty($config['discover']) ? $found : array_values(array_intersect($config['models'],$found));
    return ['status'=>$models ? 'ok' : 'incomplete','models'=>$models,'next'=>is_string($data['nextPageToken']??null) ? $data['nextPageToken'] : ''];
}
