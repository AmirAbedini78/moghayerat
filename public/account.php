<?php
declare(strict_types=1);
header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');
ini_set('display_errors','0');

function result(array $data, int $status=200): never {
    http_response_code($status);
    echo json_encode($data,JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}
function fail(string $message,int $status=400): never { result(['message'=>$message],$status); }

function attachRelay(array $setting, array $config): array {
    $setting['relay_url']=$config['relay_url']??'';
    $setting['relay_secret']=$config['relay_secret']??'';
    return $setting;
}

$private = defined('BCSRP_PREVIEW_PRIVATE_DIR') ? BCSRP_PREVIEW_PRIVATE_DIR : (getenv('BCSRP_PRIVATE_DIR') ?: dirname(__DIR__).'/accounting-private');
$action = $_GET['action'] ?? 'session';
try {
    if (!is_readable($private.'/config.php') || !is_readable($private.'/storage.php')) {
        fail('پنل حساب روی میزبان پیکربندی نشده است.',503);
    }
    $config = require $private.'/config.php';
    $config['database'] ??= $private.'/accounting.sqlite';
    $preview = defined('BCSRP_PREVIEW_PRIVATE_DIR') && !empty($config['preview_mode']);
    if (!$preview && is_readable($private.'/admin-local.php')) $config=array_replace($config,require $private.'/admin-local.php');
    require $private.'/storage.php';
    $db = accountingDb($config);
    $secure = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
    if (!$secure && !($config['local_http'] ?? false)) fail('حساب کاربری فقط روی HTTPS در دسترس است.',403);
    ini_set('session.use_strict_mode','1');
    ini_set('session.use_only_cookies','1');
    if ($preview) session_save_path($private.'/sessions');
    session_name($preview?'BCSRP_PREVIEW_ACCOUNT':'BCSRP_ACCOUNT');
    session_set_cookie_params(['path'=>'/','secure'=>$secure,'httponly'=>true,'samesite'=>'Lax']);
    session_start();
    if (time() - ($_SESSION['seen'] ?? time()) > 7200) {
        $_SESSION=[];
        session_regenerate_id(true);
    }
    $_SESSION['seen']=time();
    $csrf = $_SESSION['csrf'] ??= bin2hex(random_bytes(32));
    $user = $_SESSION['user'] ?? null;
    $adminEmail = strtolower($config['admin_email'] ?? '');
    $isAdmin = $adminEmail !== '' && ($user['email'] ?? null) === $adminEmail &&
        hash_equals(hash('sha256',$config['admin_password_hash'] ?? ''),$_SESSION['admin_token'] ?? '');
    if ($user) {
        $record = accountRecord($db, (int)$user['id']);
        if (!$record || $record['disabled']) {
            $_SESSION=[];
            session_regenerate_id(true);
            $user=null;
            $isAdmin=false;
            $csrf=$_SESSION['csrf']=bin2hex(random_bytes(32));
        } else {
            $user=['id'=>$record['id'],'email'=>$record['email'],'credits'=>$record['credits']];
            $_SESSION['user']=['id'=>$record['id'],'email'=>$record['email']];
        }
    }
    $previewActions = ['session','connection','history','register','login','logout','save','trial'];
    if ($preview && !in_array($action, $previewActions, true)) fail('این قابلیت در پیش‌نمایش غیرفعال است.',403);
    if (!$preview) {require_once $private.'/transport.php';require_once $private.'/vendor.php';}
    function providerReady(array $setting): bool {return !empty($setting['key']) && !empty($setting['models']);}
    $method = $_SERVER['REQUEST_METHOD'] ?? '';
    if ($method==='GET' && $action==='connection') {
        if (!$user) fail('ابتدا وارد حساب شوید.',401);
        if ($preview) result(['profile'=>null,'runtime'=>['error'=>'مسیرهای واقعی در پیش‌نمایش غیرفعال‌اند.']]);
        $uri=profileSecret($db,$user['id']);
        $stmt=$db->prepare('SELECT label,updated_at FROM connection_profiles WHERE user_id=?');
        $stmt->execute([$user['id']]);
        $metadata=$stmt->fetch(PDO::FETCH_ASSOC);
        result(['profile'=>$uri ? array_merge($metadata,profileMetadata($uri)) : null,
            'runtime'=>hostRuntime($config)]);
    }
    if ($method==='GET' && $action==='session') {
        result(['user'=>$user,'admin'=>$isAdmin,'csrf'=>$csrf,'preview'=>$preview,'guest_remaining'=>$preview&&!$user?max(0,2-(int)($_SESSION['trial_runs']??0)):null]);
    }
    if ($method==='GET' && $action==='history') {
        if (!$user) fail('ابتدا وارد حساب شوید.',401);
        $limit = filter_var($_GET['before'] ?? PHP_INT_MAX,FILTER_VALIDATE_INT);
        if (!$limit || $limit < 1) fail('صفحهٔ تاریخچه معتبر نیست.');
        $stmt=$db->prepare('SELECT id,payload FROM operations WHERE user_id=? AND id<? ORDER BY id DESC LIMIT 31');
        $stmt->execute([$user['id'],$limit]);
        $rows=$stmt->fetchAll(PDO::FETCH_ASSOC);
        $more=count($rows)>30;
        $rows=array_slice($rows,0,30);
        $count=$db->prepare('SELECT COUNT(*) FROM operations WHERE user_id=?');
        $count->execute([$user['id']]);
        result(['items'=>array_map(static fn($r)=>json_decode($r['payload'],true,8,JSON_THROW_ON_ERROR),$rows),
            'next'=>$more ? (int)end($rows)['id'] : null,'total'=>(int)$count->fetchColumn()]);
    }
    if ($method==='GET' && $action==='admin') {
        if (!$isAdmin) fail('دسترسی مدیر لازم است.',403);
        $stored = array_column($db->query('SELECT provider,models FROM ai_settings')->fetchAll(PDO::FETCH_ASSOC),'models','provider');
        $visible=[];
        foreach (['groq','gemini','xai'] as $provider) {
            $fallback = $config['providers'][$provider] ?? [];
            $visible[$provider]=['configured'=>isset($stored[$provider]) || !empty($fallback['key']),
                'models'=>isset($stored[$provider]) ? json_decode($stored[$provider],true) : ($fallback['models']??[])];
        }
        $svcUri = serviceConnectionSecret($db);
        $svcMeta = $svcUri ? array_merge(serviceConnectionMeta($db) ?? [], profileMetadata($svcUri)) : null;
        result(['providers'=>$visible,'enabled'=>($db->query("SELECT value FROM service_settings WHERE name='enabled'")->fetchColumn() ?: (!empty($config['enabled'])?'1':'0'))==='1',
            'relay'=>relayReady($config),'python'=>empty(hostRuntime($config)['error']),'service_connection'=>$svcMeta]);
    }
    if ($method==='GET' && $action==='users') {
        if (!$isAdmin) fail('دسترسی مدیر لازم است.',403);
        $rows=$db->query('SELECT id,email,credits,disabled,created_at FROM users ORDER BY id DESC LIMIT 300')->fetchAll(PDO::FETCH_ASSOC);
        result(['users'=>array_map(static fn($row)=>[
            'id'=>(int)$row['id'],'email'=>$row['email'],'credits'=>(int)$row['credits'],
            'disabled'=>(int)$row['disabled']===1,'created_at'=>$row['created_at'],
            'admin'=>strtolower($row['email'])===$adminEmail,
        ],$rows)]);
    }
    if ($method!=='POST') fail('درخواست نامعتبر است.',405);
    if (!in_array($_SERVER['HTTP_ORIGIN']??'', $config['allowed_origins']??[],true)) fail('مبدأ درخواست مجاز نیست.',403);
    if (strtolower(trim(explode(';',$_SERVER['CONTENT_TYPE']??'')[0]))!=='application/json') fail('قالب درخواست معتبر نیست.',415);
    $raw=file_get_contents('php://input',false,null,0,32769);
    if ($raw===false || strlen($raw)>32768) fail('درخواست بیش از حد بزرگ است.',413);
    $body=json_decode($raw,true,10);
    if (!is_array($body) || !is_string($body['csrf']??null) || !hash_equals($csrf,$body['csrf'])) fail('نشست منقضی شده است. صفحه را تازه کنید.',403);

    if ($preview && $action==='trial') {
        if ($user) result(['remaining'=>null]);
        $used=(int)($_SESSION['trial_runs']??0);
        if ($used>=2) fail('دو نوبت آزمایشی این نشست تمام شد. برای ادامه وارد حساب آزمایشی شوید.',429);
        $_SESSION['trial_runs']=$used+1;
        result(['remaining'=>1-$used]);
    }
    if ($action==='login' || $action==='register') {
        $key=hash('sha256',$_SERVER['REMOTE_ADDR']??'');
        $hour=intdiv(time(),3600);
        $stmt=$db->prepare('INSERT INTO auth_limits VALUES (?, ?, 1) ON CONFLICT(client) DO UPDATE SET requests=CASE WHEN hour=excluded.hour THEN requests+1 ELSE 1 END, hour=excluded.hour');
        $stmt->execute([$key,$hour]);
        $stmt=$db->prepare('SELECT requests FROM auth_limits WHERE client=?');
        $stmt->execute([$key]);
        if ($stmt->fetchColumn()>15) fail('تعداد تلاش‌ها بیش از حد مجاز است. بعداً دوباره امتحان کنید.',429);

        $email=$body['email']??null;
        $password=$body['password']??null;
        if (!is_string($email) || strlen($email)>254 || !filter_var($email,FILTER_VALIDATE_EMAIL) ||
            !is_string($password) || strlen($password)<12 || strlen($password)>72 || str_contains($password,"\0")) {
            fail('ایمیل معتبر و رمز ۱۲ تا ۷۲ بایتی وارد کنید.');
        }
        $email=strtolower(trim($email));
        if ($preview&&!str_ends_with($email,'@example.test')) fail('در پیش‌نمایش فقط ایمیل نمونه با پسوند @example.test پذیرفته می‌شود. از رمز حساب واقعی استفاده نکنید.',422);
        $admin=$email===$adminEmail;
        if ($action==='register') {
            if ($admin) fail('ساخت حساب با این ایمیل ممکن نیست.',409);
            $stmt=$db->prepare('INSERT OR IGNORE INTO users(email,password_hash,created_at) VALUES (?,?,?)');
            $stmt->execute([$email,password_hash($password,PASSWORD_DEFAULT),gmdate('c')]);
            if ($stmt->rowCount()!==1) fail('ساخت حساب با این ایمیل ممکن نیست.',409);
        }
        if ($admin) {
            $configured=$config['admin_password_hash']??'';
            if (!password_verify($password,$configured)) fail('ایمیل یا رمز عبور اشتباه است.',401);
            $db->prepare('INSERT OR IGNORE INTO users(email,password_hash,created_at) VALUES (?,?,?)')->execute([$email,'',gmdate('c')]);
        }
        $stmt=$db->prepare('SELECT id,email,password_hash,disabled FROM users WHERE email=?');
        $stmt->execute([$email]);
        $row=$stmt->fetch(PDO::FETCH_ASSOC);
        if (!$row || (!$admin && !password_verify($password,$row['password_hash']))) fail('ایمیل یا رمز عبور اشتباه است.',401);
        if ((int)$row['disabled']===1) fail('این حساب توسط مدیر غیرفعال شده است.',403);
        session_regenerate_id(true);
        $_SESSION=['seen'=>time(),'csrf'=>bin2hex(random_bytes(32)),
            'user'=>['id'=>(int)$row['id'],'email'=>$row['email']]];
        if ($admin) $_SESSION['admin_token']=hash('sha256',$configured);
        result(['ok'=>true]);
    }
    if ($action==='logout') {
        $_SESSION=[];
        session_regenerate_id(true);
        result(['ok'=>true]);
    }
    if ($action==='connection') {
        if ($preview) fail('در پیش‌نمایش ذخیرهٔ اطلاعات اتصال مجاز نیست.',403);
        $uri=$body['uri']??null; $label=$body['label']??'اتصال شخصی';
        if (!is_string($uri)||!is_string($label)||strlen($label)>160) fail('ورودی اتصال معتبر نیست.');
        try {$meta=profileMetadata($uri);} catch (Throwable $error) {
            $reason=$error->getMessage();
            if($reason==='mtproto_not_https_proxy') fail('MTProto فقط برای تلگرام است و اتصال HTTPS مدل‌ها را عبور نمی‌دهد.');
            if($reason==='requires_protocol_engine') fail('این لینک SS یا VMess است؛ اجرای آن به موتور پروتکل روی سرور نیاز دارد و با VLESS متفاوت است.');
            fail('ساختار لینک VLESS معتبر نیست.');
        }
        [$nonce, $encrypted] = sealAccountingSecret($uri);
        if (!$user) {
            $_SESSION['guest_connection']=['nonce'=>base64_encode($nonce),'ciphertext'=>base64_encode($encrypted),'at'=>time()];
            result(['ok'=>true,'profile'=>$meta,'temporary'=>true]);
        }
        $stmt=$db->prepare('INSERT INTO connection_profiles VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET label=excluded.label,nonce=excluded.nonce,ciphertext=excluded.ciphertext,updated_at=excluded.updated_at');
        $stmt->execute([$user['id'],$label,base64_encode($nonce),base64_encode($encrypted),gmdate('c')]);
        result(['ok'=>true,'profile'=>$meta]);
    }
    if (!$user) fail('برای ذخیره و بازیابی گزارش وارد حساب شوید.',401);
    if ($action==='save') {
        $record=$body['record']??null;
        if (!is_array($record)) fail('ساختار گزارش معتبر نیست.');
        $clean=[];
        foreach (['title'=>240,'summary'=>1200,'formula'=>400,'shortcut'=>300,'at'=>40] as $field=>$max) {
            $value=$record[$field]??'';
            if (!is_string($value) || strlen($value)>$max) fail('ساختار گزارش معتبر نیست.');
            $clean[$field]=$value;
        }
        if ($clean['title']==='' || !preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/D',$clean['at']) || strtotime($clean['at'])===false) fail('زمان گزارش معتبر نیست.');
        foreach (['files'=>2,'columns'=>8] as $field=>$max) {
            $values=$record[$field]??[];
            if (!is_array($values)||!array_is_list($values)||count($values)>$max) fail('ساختار گزارش معتبر نیست.');
            foreach ($values as $value) if (!is_string($value)||strlen($value)>1500) fail('ساختار گزارش معتبر نیست.');
            $clean[$field]=$values;
        }
        $stats=$record['stats']??null;
        if (!is_array($stats) || !$stats || array_diff(array_keys($stats),['rows','updated','review','matched','bankOpen','bookOpen','errors','manual'])) fail('آمار گزارش معتبر نیست.');
        foreach ($stats as $value) if (!is_int($value)||$value<0||$value>24000) fail('آمار گزارش معتبر نیست.');
        $clean['stats']=$stats;
        $payload=json_encode($clean,JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        $stmt=$db->prepare('INSERT OR IGNORE INTO operations(user_id,fingerprint,created_at,payload)
            SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM operations WHERE user_id=?)<500');
        $stmt->execute([$user['id'],hash('sha256',$payload),gmdate('c'),$payload,$user['id']]);
        if (!$stmt->rowCount()) {
            $exists=$db->prepare('SELECT 1 FROM operations WHERE user_id=? AND fingerprint=?');
            $exists->execute([$user['id'],hash('sha256',$payload)]);
            if (!$exists->fetchColumn()) fail('سقف ۵۰۰ گزارش حساب پر شده است.',409);
        }
        result(['ok'=>true]);
    }
    if ($action==='discover' || $action==='test-provider') {
        if (!$isAdmin) fail('دسترسی مدیر لازم است.',403);
        $provider=$body['provider']??null;
        $key=$body['key']??'';
        if (!in_array($provider,['groq','gemini','xai'],true) || !is_string($key) || strlen($key)>512 ||
            ($key!=='' && !preg_match('/^[A-Za-z0-9._-]+$/D',$key))) fail('کلید یا ارائه‌دهنده معتبر نیست.');
        $stored=storedProviders($db);
        $setting=$stored[$provider]??($config['providers'][$provider]??[]);
        if ($key!=='') $setting['key']=$key;
        if (empty($setting['key'])) fail('ابتدا کلید API را وارد کنید.');
        $setting=attachRelay($setting,$config);
        $route=$body['route']??'direct';
        $proxy=null;
        if ($route==='personal') {
            $uri=profileSecret($db,(int)$user['id']);
            if (!$uri || !profileMetadata($uri)['supported']) fail('ابتدا کانفیگ شخصی پشتیبانی‌شده ذخیره کنید.');
            $proxy=['uri'=>$uri,'config'=>$config];
        } elseif ($route==='service') {
            $uri=serviceConnectionSecret($db);
            if (!$uri || !profileMetadata($uri)['supported']) fail('ابتدا کانفیگ اشتراکی مدیر را ذخیره کنید.');
            $proxy=['uri'=>$uri,'config'=>$config];
        } elseif ($route==='relay') {
            if (!relayReady($config)) fail('رلهٔ خروجی روی میزبان تنظیم نشده است.');
            $proxy=['relay'=>true,'config'=>$config];
        } elseif ($route!=='direct') fail('مسیر اتصال معتبر نیست.');
        $requestHour=intdiv(time(),3600);
        $requestCount=($_SESSION['provider_request_hour']??0)===$requestHour ? ($_SESSION['provider_request_count']??0) : 0;
        if ($requestCount>=60) fail('سقف ۶۰ آزمون در ساعت پر شده است.',429);
        $_SESSION['provider_request_hour']=$requestHour;
        $_SESSION['provider_request_count']=$requestCount+1;
        $setting['models']=$setting['models']??['discovery'];
        if (!$setting['models']) $setting['models']=['discovery'];
        if ($action==='discover') {
            $setting['discover']=true;
            $models=[];$next='';$pages=0;
            do {
                $answer=vendor($provider,$setting,$proxy,'',[],[],$next);
                if ($answer['status']!=='ok') result(['status'=>$answer['status'],'transport_error'=>$answer['transport_error']??null,'http_code'=>$answer['http_code']??null,'models'=>[]]);
                $models=array_merge($models,$answer['models']);
                $next=$answer['next']??'';
                $pages++;
            } while ($next!=='' && $pages<5);
            if ($next!=='') fail('فهرست مدل‌ها کامل دریافت نشد؛ دوباره تلاش کنید.',502);
            $models=array_values(array_unique($models));sort($models);
            $_SESSION['verified_provider'][$provider]=['key'=>hash('sha256',$setting['key']),'models'=>$models,'at'=>time()];
            result(['status'=>'ok','models'=>$models]);
        }
        $model=$body['model']??'';
        $verified=$_SESSION['verified_provider'][$provider]??[];
        $allowed=($verified['key']??'')===hash('sha256',$setting['key']) && time()-($verified['at']??0)<1800 ? ($verified['models']??[]) : ($setting['models']??[]);
        if (!is_string($model)||!in_array($model,$allowed,true)) fail('مدل را از فهرست تأییدشده انتخاب کنید.');
        $answer=vendor($provider,$setting,$proxy,$model,['Reply with OK only.','Connection test.']);
        result(['status'=>$answer['status'],'transport_error'=>$answer['transport_error']??null,'http_code'=>$answer['http_code']??null,'model'=>$model]);
    }
    if ($action==='service') {
        if (!$isAdmin) fail('دسترسی مدیر لازم است.',403);
        $active=($body['enabled']??false)===true;
        $db->prepare('INSERT INTO service_settings VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value')->execute(['enabled',$active?'1':'0']);
        result(['ok'=>true,'enabled'=>$active]);
    }
    if ($action==='service-connection') {
        if (!$isAdmin) fail('دسترسی مدیر لازم است.',403);
        $uri=trim((string)($body['uri']??''));
        $label=trim((string)($body['label']??'مسیر اشتراکی مدیر')) ?: 'مسیر اشتراکی مدیر';
        if (strlen($label)>160) fail('نام اتصال طولانی است.');
        if ($uri==='') {
            clearServiceConnection($db);
            result(['ok'=>true,'profile'=>null]);
        }
        try {$meta=profileMetadata($uri);} catch (Throwable $error) {
            $reason=$error->getMessage();
            if($reason==='mtproto_not_https_proxy') fail('پروکسی MTProto تلگرام فقط ترافیک تلگرام را عبور می‌دهد و امکان عبور HTTPS مدل‌های هوش مصنوعی را ندارد. از VLESS، VMess یا SS استفاده کنید.');
            if($reason==='requires_protocol_engine') fail('این لینک به موتور پروتکل روی سرور نیاز دارد.');
            fail('ساختار لینک اتصال معتبر نیست.');
        }
        saveServiceConnection($db,$label,$uri);
        result(['ok'=>true,'profile'=>array_merge(['label'=>$label,'updated_at'=>gmdate('c')],$meta)]);
    }
    if ($action==='provider') {
        if (!$isAdmin) fail('دسترسی مدیر لازم است.',403);
        $provider=$body['provider']??null;
        $key=$body['key']??null;
        $models=$body['models']??null;
        if (!in_array($provider,['groq','gemini','xai'],true)||!is_string($key)||strlen($key)>512||
            ($key!=='' && !preg_match('/^[A-Za-z0-9._-]+$/D',$key))||!is_array($models)||!array_is_list($models)||count($models)<1||count($models)>30) {
            fail('ارائه‌دهنده و کلید معتبر و بین ۱ تا ۳۰ مدل انتخاب کنید.');
        }
        foreach ($models as $model) {
            if (!is_string($model)||!preg_match('~^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$~D',$model)) fail('شناسهٔ مدل معتبر نیست.');
        }
        $stored=storedProviders($db);
        if ($key==='') $key=$stored[$provider]['key']??($config['providers'][$provider]['key']??'');
        if ($key==='') fail('ابتدا کلید را بررسی کنید.');
        $verified=$_SESSION['verified_provider'][$provider]??[];
        if (($verified['key']??'')!==hash('sha256',$key) || time()-($verified['at']??0)>1800 || array_diff($models,$verified['models']??[])) {
            fail('ابتدا بررسی کلید را اجرا و مدل‌ها را از فهرست دریافتی انتخاب کنید.');
        }
        [$nonce, $encrypted] = sealAccountingSecret($key);
        $stmt=$db->prepare('INSERT INTO ai_settings VALUES(?,?,?,?) ON CONFLICT(provider) DO UPDATE SET nonce=excluded.nonce,ciphertext=excluded.ciphertext,models=excluded.models');
        $stmt->execute([$provider,base64_encode($nonce),base64_encode($encrypted),json_encode(array_values(array_unique($models)),JSON_THROW_ON_ERROR)]);
        $db->prepare('INSERT INTO service_settings VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value')->execute(['enabled','1']);
        result(['ok'=>true,'enabled'=>true]);
    }
    if ($action==='user-create') {
        if (!$isAdmin) fail('دسترسی مدیر لازم است.',403);
        $email=$body['email']??null;
        $password=$body['password']??null;
        $credits=filter_var($body['credits']??0,FILTER_VALIDATE_INT);
        if (!is_string($email) || strlen($email)>254 || !filter_var($email,FILTER_VALIDATE_EMAIL) ||
            !is_string($password) || strlen($password)<12 || strlen($password)>72 || str_contains($password,"\0") ||
            $credits===false || $credits<0 || $credits>1000000) {
            fail('ایمیل، رمز ۱۲ تا ۷۲ بایتی و اعتبار معتبر وارد کنید.');
        }
        $email=strtolower(trim($email));
        if ($email===$adminEmail) fail('ساخت حساب با ایمیل مدیر ممکن نیست.',409);
        $stmt=$db->prepare('INSERT OR IGNORE INTO users(email,password_hash,credits,created_at) VALUES (?,?,?,?)');
        $stmt->execute([$email,password_hash($password,PASSWORD_DEFAULT),$credits,gmdate('c')]);
        if ($stmt->rowCount()!==1) fail('ساخت حساب با این ایمیل ممکن نیست.',409);
        $id=(int)$db->lastInsertId();
        if ($credits>0) setUserCredits($db,$id,$credits,'admin-create');
        result(['ok'=>true,'user'=>accountRecord($db,$id)]);
    }
    if ($action==='user-update') {
        if (!$isAdmin) fail('دسترسی مدیر لازم است.',403);
        $id=filter_var($body['id']??null,FILTER_VALIDATE_INT);
        if (!$id) fail('کاربر معتبر نیست.');
        $target=accountRecord($db,$id);
        if (!$target) fail('کاربر پیدا نشد.',404);
        $adminTarget=strtolower($target['email'])===$adminEmail;
        if (array_key_exists('credits',$body)) {
            $credits=filter_var($body['credits'],FILTER_VALIDATE_INT);
            if ($credits===false || $credits<0 || $credits>1000000) fail('اعتبار معتبر نیست.');
            setUserCredits($db,$id,$credits,'admin-adjust');
        }
        if (array_key_exists('disabled',$body)) {
            if ($adminTarget) fail('حساب مدیر را نمی‌توان غیرفعال کرد.');
            $disabled=($body['disabled']??false)===true;
            $db->prepare('UPDATE users SET disabled=? WHERE id=?')->execute([$disabled?1:0,$id]);
        }
        if (!empty($body['password'])) {
            if ($adminTarget) fail('رمز مدیر از تنظیمات میزبان عوض می‌شود.');
            $password=$body['password'];
            if (!is_string($password)||strlen($password)<12||strlen($password)>72||str_contains($password,"\0")) fail('رمز ۱۲ تا ۷۲ بایتی وارد کنید.');
            $db->prepare('UPDATE users SET password_hash=? WHERE id=?')->execute([password_hash($password,PASSWORD_DEFAULT),$id]);
        }
        result(['ok'=>true,'user'=>accountRecord($db,$id)]);
    }
    fail('مسیر پیدا نشد.',404);
} catch (Throwable $error) {
    error_log('BCSRP account unavailable: '.get_class($error));
    fail('پنل حساب در دسترس نیست. تنظیمات PHP، پایگاه داده و کلید رمزنگاری را بررسی کنید.',503);
}
