<?php
declare(strict_types=1);

function pythonCandidates(array $config): array {
    $listed = [];
    if (!empty($config['python_binary']) && is_string($config['python_binary'])) {
        $listed[] = $config['python_binary'];
    }
    foreach ([
        '/usr/bin/python3', '/usr/local/bin/python3', '/usr/bin/python',
        '/opt/alt/python313/bin/python3', '/opt/alt/python312/bin/python3',
        '/opt/alt/python311/bin/python3', '/opt/alt/python310/bin/python3',
        '/opt/alt/python39/bin/python3', '/opt/alt/python38/bin/python3',
        '/opt/rh/rh-python311/root/usr/bin/python3',
    ] as $path) {
        $listed[] = $path;
    }
    return array_values(array_unique($listed));
}

function pythonTransport(array $input, array $config): array {
    if (!function_exists('proc_open')) return ['error'=>'python_process_unavailable'];
    $worker = __DIR__.'/vless_transport.py';
    if (!is_readable($worker)) return ['error'=>'python_runtime_unavailable'];
    $last = ['error'=>'python_runtime_unavailable'];
    foreach (pythonCandidates($config) as $binary) {
        if (!is_string($binary) || $binary === '' || str_contains($binary, "\0")) continue;
        $process = @proc_open([$binary, '-I', $worker], [0=>['pipe','r'], 1=>['pipe','w'], 2=>['pipe','w']], $pipes, __DIR__);
        if (!is_resource($process)) continue;
        foreach ($pipes as $pipe) stream_set_blocking($pipe, false);
        $request = json_encode($input, JSON_THROW_ON_ERROR);
        $sent = 0; $output = ''; $started = microtime(true); $failed = false;
        $budget = max(20, min(150, (int)($input['timeout'] ?? 12) + 8));
        while (true) {
            if (microtime(true) - $started > $budget) { $failed = true; break; }
            if (isset($pipes[0]) && $sent < strlen($request)) {
                $written = @fwrite($pipes[0], substr($request, $sent, 8192));
                if ($written === false) { $failed = true; break; }
                $sent += $written;
            }
            if (isset($pipes[0]) && $sent === strlen($request)) { fclose($pipes[0]); unset($pipes[0]); }
            $output .= stream_get_contents($pipes[1], 65536) ?: '';
            stream_get_contents($pipes[2], 65536);
            if (strlen($output) > 8000000) { $failed = true; break; }
            $status = proc_get_status($process);
            if (!$status['running']) {
                $output .= stream_get_contents($pipes[1]) ?: '';
                break;
            }
            usleep(10000);
        }
        if ($failed) proc_terminate($process, 9);
        foreach ($pipes as $pipe) if (is_resource($pipe)) fclose($pipe);
        proc_close($process);
        if ($failed) return ['error'=>'transport_timeout'];
        $answer = json_decode($output, true, 8);
        if (is_array($answer)) return $answer;
        $last = ['error'=>'invalid_transport_response'];
    }
    return $last;
}

function relayReady(array $config): bool {
    $url = $config['relay_url'] ?? '';
    $secret = $config['relay_secret'] ?? '';
    return is_string($url) && is_string($secret) && strlen($secret) >= 24 && strlen($secret) <= 200
        && preg_match('#^https://[A-Za-z0-9.-]+(?::[0-9]{2,5})?(?:/[A-Za-z0-9._~/-]*)?$#D', $url) === 1;
}

function relayTransport(array $input, array $config): array {
    if (!relayReady($config) || !function_exists('curl_init')) return ['error'=>'relay_unavailable'];
    $url = $input['url'] ?? '';
    $host = is_string($url) ? parse_url($url, PHP_URL_HOST) : null;
    if (!in_array($host, ['api.groq.com', 'generativelanguage.googleapis.com', 'api.x.ai'], true)) {
        return ['error'=>'target_not_allowed'];
    }
    $payload = json_encode([
        'url'=>$url,
        'method'=>$input['method'] ?? 'GET',
        'headers'=>$input['headers'] ?? [],
        'body'=>$input['body'] ?? '',
    ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    $response = '';
    $curl = curl_init($config['relay_url']);
    curl_setopt_array($curl, [
        CURLOPT_POST=>true,
        CURLOPT_POSTFIELDS=>$payload,
        CURLOPT_HTTPHEADER=>[
            'Content-Type: application/json',
            'Authorization: Bearer '.$config['relay_secret'],
        ],
        CURLOPT_FOLLOWLOCATION=>false,
        CURLOPT_CONNECTTIMEOUT=>5,
        CURLOPT_TIMEOUT=>max(18, min(150, (int)($input['timeout'] ?? 12) + 6)),
        CURLOPT_SSL_VERIFYPEER=>true,
        CURLOPT_SSL_VERIFYHOST=>2,
        CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,
        CURLOPT_WRITEFUNCTION=>static function ($curl, string $chunk) use (&$response): int {
            if (strlen($response) + strlen($chunk) > 2500000) return 0;
            $response .= $chunk;
            return strlen($chunk);
        },
    ]);
    $ok = curl_exec($curl);
    $code = (int)curl_getinfo($curl, CURLINFO_HTTP_CODE);
    curl_close($curl);
    if (!$ok) return ['error'=>'relay_unreachable'];
    $answer = json_decode($response, true, 8);
    if (!is_array($answer)) return ['error'=>'invalid_transport_response'];
    if ($code === 401 || $code === 403) return ['error'=>'relay_forbidden'];
    if (isset($answer['error']) && is_string($answer['error'])) return ['error'=>$answer['error']];
    if (!isset($answer['http_code'], $answer['body'])) return ['error'=>'invalid_transport_response'];
    return ['http_code'=>(int)$answer['http_code'], 'body'=>(string)$answer['body']];
}

function hostRuntime(array $config): array {
    $python = pythonTransport(['capabilities'=>true], $config);
    $relay = relayReady($config);
    if (!isset($python['error'])) {
        $python['relay'] = $relay;
        $python['curl'] = function_exists('curl_init');
        return $python;
    }
    return [
        'error'=>$python['error'],
        'python'=>false,
        'relay'=>$relay,
        'curl'=>function_exists('curl_init'),
        'supported'=>$relay ? ['relay'] : [],
        'engine'=>false,
        'engine_status'=>$relay ? 'relay_ready' : 'python_runtime_unavailable',
    ];
}

function hostTransport(array $input, array $config): array {
    $python = pythonTransport($input, $config);
    if (!isset($python['error'])) return $python;
    if (relayReady($config)) {
        $relay = relayTransport($input, $config);
        if (!isset($relay['error'])) return $relay;
        return ['error'=>$python['error'], 'relay_error'=>$relay['error']];
    }
    return $python;
}

function profileSecret(PDO $db, int $userId): ?string {
    $stmt=$db->prepare('SELECT nonce,ciphertext FROM connection_profiles WHERE user_id=?');
    $stmt->execute([$userId]);
    $row=$stmt->fetch(PDO::FETCH_ASSOC);
    if (!$row) return null;
    $plain=openAccountingSecret(base64_decode($row['ciphertext'],true), base64_decode($row['nonce'],true));
    if ($plain===false) throw new RuntimeException('Profile unavailable');
    return $plain;
}

function profileMetadata(string $uri): array {
    if (strlen($uri)>4096 || preg_match('/[\r\n\x00]/',$uri)) throw new InvalidArgumentException('invalid_profile');
    if (preg_match('~^(?:https?://t\.me/proxy|tg://proxy)~i',$uri)) throw new InvalidArgumentException('mtproto_not_https_proxy');
    if (str_starts_with($uri, 'ss://')) {
        $address = explode('#', $uri, 2)[0];
        $at = strrpos($address, '@');
        if ($at !== false) {
            $host = parse_url('ss://'.substr($address, $at + 1), PHP_URL_HOST);
            if ($host === '0.0.0.0') throw new InvalidArgumentException('non_public_proxy');
        }
    }
    if (str_starts_with($uri,'ss://') || str_starts_with($uri,'vmess://')) return ['protocol'=>str_starts_with($uri,'ss://')?'SS':'VMess','transport'=>'engine','security'=>'protocol','supported'=>is_executable(__DIR__.'/sing-box')];
    $parts=parse_url($uri);
    if (!$parts || ($parts['scheme']??'')!=='vless' || empty($parts['host']) || empty($parts['user'])) {
        throw new InvalidArgumentException('invalid_profile');
    }
    if (!preg_match('/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD',rawurldecode($parts['user']))) {
        throw new InvalidArgumentException('invalid_uuid');
    }
    parse_str($parts['query']??'', $query);
    $transport=$query['type']??'tcp'; $security=$query['security']??'';
    $supported=in_array($transport,['tcp','raw'],true) && $security==='tls' &&
        empty($query['flow']) && empty($query['fp']) && ($query['encryption']??'none')==='none' &&
        in_array($query['allowInsecure']??'0',['0','false',''],true);
    return ['protocol'=>'VLESS','transport'=>$transport,'security'=>$security,'supported'=>$supported || is_executable(__DIR__.'/sing-box')];
}
