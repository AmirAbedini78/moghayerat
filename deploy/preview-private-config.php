<?php
declare(strict_types=1);
// Only copied outside the preview document root by deploy/cpanel-preview.sh.
$loopback = PHP_SAPI === 'cli-server' && ($_SERVER['SERVER_NAME'] ?? '') === '127.0.0.1' && (string)($_SERVER['SERVER_PORT'] ?? '') === '8766';
return [
    'preview_mode' => true,
    'database' => __DIR__.'/preview.sqlite',
    'allowed_origins' => $loopback ? ['http://127.0.0.1:8766'] : ['https://moghayerat-preview.bcsrp.ir'],
    'local_http' => $loopback,
];
