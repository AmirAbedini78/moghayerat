<?php
declare(strict_types=1);

function pythonTransport(array $input, array $config): array {
    if (!function_exists('proc_open')) return ['error'=>'python_process_unavailable'];
    $binary = $config['python_binary'] ?? '/usr/bin/python3';
    if ($binary === '/usr/bin/python3' && !is_executable($binary) && is_executable('/usr/local/bin/python3')) {
        $binary = '/usr/local/bin/python3';
    }
    $worker = __DIR__.'/vless_transport.py';
    if (!is_string($binary) || !is_executable($binary) || !is_readable($worker)) return ['error'=>'python_runtime_unavailable'];
    $process = @proc_open([$binary,'-I',$worker],[0=>['pipe','r'],1=>['pipe','w'],2=>['pipe','w']],$pipes,__DIR__);
    if (!is_resource($process)) return ['error'=>'python_process_unavailable'];
    foreach ($pipes as $pipe) stream_set_blocking($pipe,false);
    $request=json_encode($input,JSON_THROW_ON_ERROR);
    $sent=0; $output=''; $started=microtime(true); $failed=false;
    while (true) {
        if (microtime(true)-$started>20) {$failed=true;break;}
        if (isset($pipes[0]) && $sent<strlen($request)) {
            $written=@fwrite($pipes[0],substr($request,$sent,8192));
            if ($written===false) {$failed=true;break;}
            $sent+=$written;
        }
        if (isset($pipes[0]) && $sent===strlen($request)) {fclose($pipes[0]);unset($pipes[0]);}
        $output.=stream_get_contents($pipes[1],65536) ?: '';
        stream_get_contents($pipes[2],65536);
        if (strlen($output)>3200000) {$failed=true;break;}
        $status=proc_get_status($process);
        if (!$status['running']) {
            $output.=stream_get_contents($pipes[1]) ?: '';
            break;
        }
        usleep(10000);
    }
    if ($failed) proc_terminate($process,9);
    foreach ($pipes as $pipe) fclose($pipe);
    proc_close($process);
    if ($failed) return ['error'=>'transport_timeout'];
    $answer=json_decode($output,true,8);
    return is_array($answer) ? $answer : ['error'=>'invalid_transport_response'];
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
