<?php
declare(strict_types=1);

function accountingDb(array $config): PDO {
    $path = $config['database'] ?? '';
    if ($path === '' || !extension_loaded('pdo_sqlite')) throw new RuntimeException('Database unavailable');
    $mask = umask(0077);
    try {
        $db = new PDO('sqlite:' . $path, null, null, [PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
        $db->exec('PRAGMA busy_timeout=3500; PRAGMA foreign_keys=ON');
        $db->exec("CREATE TABLE IF NOT EXISTS service_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS operations (
            id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
            fingerprint TEXT NOT NULL, created_at TEXT NOT NULL, payload TEXT NOT NULL,
            UNIQUE(user_id,fingerprint)
        );
        CREATE TABLE IF NOT EXISTS ai_settings (
            provider TEXT PRIMARY KEY, nonce TEXT NOT NULL, ciphertext TEXT NOT NULL, models TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS connection_profiles (
            user_id INTEGER PRIMARY KEY REFERENCES users(id), label TEXT NOT NULL,
            nonce TEXT NOT NULL, ciphertext TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS auth_limits (
            client TEXT PRIMARY KEY, hour INTEGER NOT NULL, requests INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS credit_ledger (
            id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
            delta INTEGER NOT NULL, balance INTEGER NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS service_connection (
            id INTEGER PRIMARY KEY CHECK(id=1), label TEXT NOT NULL,
            nonce TEXT NOT NULL, ciphertext TEXT NOT NULL, updated_at TEXT NOT NULL
        );");
        ensureAccountSchema($db);
    } finally { umask($mask); }
    return $db;
}

function ensureAccountSchema(PDO $db): void {
    $columns = [];
    foreach ($db->query('PRAGMA table_info(users)') as $column) $columns[$column['name']] = true;
    if (empty($columns['disabled'])) $db->exec('ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0');
    if (empty($columns['credits'])) $db->exec('ALTER TABLE users ADD COLUMN credits INTEGER NOT NULL DEFAULT 0');
    if (empty($columns['created_at'])) $db->exec("ALTER TABLE users ADD COLUMN created_at TEXT NOT NULL DEFAULT ''");
}

function accountRecord(PDO $db, int $userId): ?array {
    $stmt = $db->prepare('SELECT id,email,credits,disabled,created_at FROM users WHERE id=?');
    $stmt->execute([$userId]);
    $row = $stmt->fetch(PDO::FETCH_ASSOC);
    if (!$row) return null;
    return [
        'id'=>(int)$row['id'],
        'email'=>$row['email'],
        'credits'=>(int)$row['credits'],
        'disabled'=>(int)$row['disabled']===1,
        'created_at'=>$row['created_at'],
    ];
}

function setUserCredits(PDO $db, int $userId, int $credits, string $reason): array {
    if ($credits < 0 || $credits > 1000000) throw new InvalidArgumentException('credits');
    $db->beginTransaction();
    try {
        $stmt = $db->prepare('SELECT credits FROM users WHERE id=?');
        $stmt->execute([$userId]);
        $current = $stmt->fetchColumn();
        if ($current === false) throw new RuntimeException('missing_user');
        $delta = $credits - (int)$current;
        $db->prepare('UPDATE users SET credits=? WHERE id=?')->execute([$credits, $userId]);
        $db->prepare('INSERT INTO credit_ledger(user_id,delta,balance,reason,created_at) VALUES(?,?,?,?,?)')
            ->execute([$userId, $delta, $credits, $reason, gmdate('c')]);
        $db->commit();
    } catch (Throwable $error) {
        if ($db->inTransaction()) $db->rollBack();
        throw $error;
    }
    return accountRecord($db, $userId);
}

function accountingSecret(): string {
    $encoded=getenv('BCSRP_SECRET_KEY') ?: (is_readable(__DIR__.'/master.key') ? trim(file_get_contents(__DIR__.'/master.key')) : '');
    $key = base64_decode($encoded, true);
    if (!is_string($key) || strlen($key)!==32) {
        throw new RuntimeException('Key store unavailable');
    }
    return $key;
}

function sealAccountingSecret(string $plain): array {
    $key = accountingSecret();
    if (function_exists('sodium_crypto_secretbox')) {
        $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
        return [$nonce, sodium_crypto_secretbox($plain, $nonce, $key)];
    }
    $nonce = random_bytes(12);
    $tag = '';
    $sealed = openssl_encrypt($plain, 'aes-256-gcm', hash_hkdf('sha256', $key, 32, 'bcsrp-storage-aes-gcm-v1'), OPENSSL_RAW_DATA, $nonce, $tag, 'bcsrp-storage-v1', 16);
    if ($sealed === false || strlen($tag) !== 16) throw new RuntimeException('Secret encryption failed');
    return [$nonce, $tag . $sealed];
}

function openAccountingSecret(string|false $sealed, string|false $nonce): string|false {
    if ($sealed === false || $nonce === false) return false;
    $key = accountingSecret();
    if (strlen($nonce) === 12 && strlen($sealed) >= 16) {
        return openssl_decrypt(substr($sealed, 16), 'aes-256-gcm', hash_hkdf('sha256', $key, 32, 'bcsrp-storage-aes-gcm-v1'), OPENSSL_RAW_DATA, $nonce, substr($sealed, 0, 16), 'bcsrp-storage-v1');
    }
    if (strlen($nonce) === 24 && function_exists('sodium_crypto_secretbox_open')) {
        return sodium_crypto_secretbox_open($sealed, $nonce, $key);
    }
    return false;
}

function storedProviders(PDO $db): array {
    $providers = [];
    foreach ($db->query('SELECT provider,nonce,ciphertext,models FROM ai_settings') as $row) {
        $key = openAccountingSecret(base64_decode($row['ciphertext'],true), base64_decode($row['nonce'],true));
        $models = json_decode($row['models'],true,4,JSON_THROW_ON_ERROR);
        if ($key === false) throw new RuntimeException('Stored key cannot be decrypted');
        $providers[$row['provider']] = ['key'=>$key,'models'=>$models];
    }
    return $providers;
}

function serviceConnectionSecret(PDO $db): ?string {
    $row = $db->query('SELECT nonce,ciphertext FROM service_connection WHERE id=1')->fetch(PDO::FETCH_ASSOC);
    if (!$row) return null;
    $plain = openAccountingSecret(base64_decode($row['ciphertext'], true), base64_decode($row['nonce'], true));
    if ($plain === false) throw new RuntimeException('Service connection unavailable');
    return $plain;
}

function serviceConnectionMeta(PDO $db): ?array {
    $row = $db->query('SELECT label,updated_at FROM service_connection WHERE id=1')->fetch(PDO::FETCH_ASSOC);
    return $row ?: null;
}

function saveServiceConnection(PDO $db, string $label, string $uri): void {
    [$nonce, $encrypted] = sealAccountingSecret($uri);
    $stmt = $db->prepare('INSERT INTO service_connection VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET label=excluded.label,nonce=excluded.nonce,ciphertext=excluded.ciphertext,updated_at=excluded.updated_at');
    $stmt->execute([$label, base64_encode($nonce), base64_encode($encrypted), gmdate('c')]);
}

function clearServiceConnection(PDO $db): void {
    $db->exec('DELETE FROM service_connection WHERE id=1');
}
