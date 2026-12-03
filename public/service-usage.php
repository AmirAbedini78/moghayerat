<?php
declare(strict_types=1);
header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
ini_set('display_errors','0');

function usageResponse(array $body, int $status=200): never {
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_UNICODE);
    exit;
}

require_once __DIR__.'/visit-info.php';
$sites = ['moghayerat.bcsrp.ir'=>'bank','excel-formula.bcsrp.ir'=>'formula'];
$host = strtolower($_SERVER['HTTP_HOST'] ?? '');
$site = $sites[$host] ?? null;
$method = $_SERVER['REQUEST_METHOD'] ?? '';
if (!$site || !in_array($method, ['GET','POST'], true)) usageResponse([], 404);
if ($method === 'POST' && ($_SERVER['HTTP_ORIGIN'] ?? '') !== 'https://'.$host) usageResponse([],403);

try {
    $private = getenv('BCSRP_PRIVATE_DIR') ?: dirname(__DIR__).'/accounting-private';
    $user = null;
    $adminToken = '';
    $loginObserved = false;
    if (isset($_COOKIE['BCSRP_ACCOUNT'])) {
        ini_set('session.use_strict_mode','1');
        ini_set('session.use_only_cookies','1');
        session_name('BCSRP_ACCOUNT');
        session_set_cookie_params(['path'=>'/','secure'=>true,'httponly'=>true,'samesite'=>'Lax']);
        session_start();
        if (time()-($_SESSION['seen'] ?? 0) <= 7200) {
            $user = $_SESSION['user'] ?? null;
            $adminToken = $_SESSION['admin_token'] ?? '';
            if ($method==='POST' && $user && empty($_SESSION['usage_login_seen'])) {
                $_SESSION['usage_login_seen'] = true;
                $loginObserved = true;
            }
        }
        session_write_close();
    }
    if ($method==='GET') {
        if (!$user || $adminToken==='') usageResponse([],403);
        $config = require $private.'/config.php';
        if (is_readable($private.'/admin-local.php')) {
            $config = array_replace($config,require $private.'/admin-local.php');
        }
        $adminEmail = strtolower($config['admin_email'] ?? '');
        $passwordHash = $config['admin_password_hash'] ?? '';
        if ($adminEmail==='' || $passwordHash==='' || $user['email']!==$adminEmail ||
            !hash_equals(hash('sha256',$passwordHash),$adminToken)) usageResponse([],403);
    }
    $mask = umask(0077);
    try {
        $db = new PDO('sqlite:'.$private.'/service-usage.sqlite',null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
        $db->exec('PRAGMA busy_timeout=3000');
        $db->exec('CREATE TABLE IF NOT EXISTS daily_usage (
            day TEXT NOT NULL, service TEXT NOT NULL, device TEXT NOT NULL,
            views INTEGER NOT NULL, signed_in_views INTEGER NOT NULL, observed_sessions INTEGER NOT NULL,
            PRIMARY KEY(day,service,device)
        )');
        $db->exec("CREATE TABLE IF NOT EXISTS visit_events(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, service TEXT, ip TEXT, country TEXT, device TEXT, model TEXT, os TEXT, browser TEXT, signed INTEGER, login_seen INTEGER)");
        $db->exec('CREATE INDEX IF NOT EXISTS visit_events_at ON visit_events(at)');
    } finally { umask($mask); }

    $now = new DateTimeImmutable('now',new DateTimeZone('Asia/Tehran'));
    if ($method==='POST') {
        if (($_SERVER['HTTP_DNT'] ?? '')==='1' || ($_SERVER['HTTP_SEC_GPC'] ?? '')==='1') usageResponse(['ok'=>true]);
        $ua = $_SERVER['HTTP_USER_AGENT'] ?? '';
        if ($ua==='' || preg_match('/bot|crawler|spider|headless/i',$ua)) usageResponse(['ok'=>true]);
        $device = preg_match('/ipad|tablet|android(?!.*mobile)/i',$ua) ? 'tablet'
            : (preg_match('/mobile|iphone|android/i',$ua) ? 'mobile' : 'desktop');
        $write = $db->prepare('INSERT INTO daily_usage VALUES(?,?,?,1,?,?)
            ON CONFLICT(day,service,device) DO UPDATE SET views=views+1,
            signed_in_views=signed_in_views+excluded.signed_in_views,
            observed_sessions=observed_sessions+excluded.observed_sessions');
        $payload=json_decode(file_get_contents('php://input',false,null,0,1024),true);
        $model=is_string($payload['model']??null) ? substr(preg_replace('/[^a-zA-Z0-9 ._()-]/','',$payload['model']),0,80) : '';
        $ip=$_SERVER['REMOTE_ADDR']??'';
        if (!filter_var($ip,FILTER_VALIDATE_IP)) $ip='';
        $os=''; foreach (['Android','iPhone','iPad','Windows','Mac OS','Linux'] as $name) {
            if (stripos($ua,$name)!==false) { $os=$name; break; }
        }
        if ($model==='' && preg_match('~\b(iPhone|iPad)\b~',$ua,$m)) $model=$m[1];
        $country=visitCountry($ip,$private);
        $db->beginTransaction();
        $event=$db->prepare('INSERT INTO visit_events(at,service,ip,country,device,model,os,browser,signed,login_seen) VALUES(?,?,?,?,?,?,?,?,?,?)');
        $event->execute([time(),$site,$ip,$country,$device,$model,$os,visitBrowser($ua),(int)(bool)$user,(int)$loginObserved]);
        $db->prepare('DELETE FROM visit_events WHERE at<?')->execute([time()-30*86400]);
        $write->execute([$now->format('Y-m-d'),$site,$device,$user ? 1 : 0,$loginObserved ? 1 : 0]);
        $db->commit();
        usageResponse(['ok'=>true]);
    }
    $read = $db->prepare('SELECT * FROM daily_usage WHERE day>=? ORDER BY day DESC,service,device');
    $read->execute([$now->modify('-29 days')->format('Y-m-d')]);
    $before=max(0,(int)($_GET['before']??0));
    $events=$db->prepare('SELECT * FROM visit_events WHERE at>=? AND (CAST(? AS INTEGER)=0 OR id<?) ORDER BY id DESC LIMIT 101');
    $events->execute([time()-30*86400,$before?:'0',$before]);
    $list=$events->fetchAll(PDO::FETCH_ASSOC);
    $more=count($list)>100;
    if ($more) array_pop($list);
    usageResponse(['rows'=>$read->fetchAll(PDO::FETCH_ASSOC),'events'=>$list,'more'=>$more]);
} catch (Throwable $e) {
    error_log('BCSRP usage failed: '.get_class($e));
    usageResponse([],503);
}
