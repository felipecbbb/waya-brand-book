<?php
/**
 * Devuelve la ficha de reserva firmada de un cliente (app_metadata.waya_ficha)
 * para mostrarla en el panel → Clientes. Solo staff.
 *
 * La guardan firmar-contrato.php (reserva en la web) y ficha-publica.php
 * (enlace que la escuela manda por WhatsApp).
 */

require_once __DIR__ . '/config-secreto.php';

header('Content-Type: application/json; charset=utf-8');

function fin(int $codigo, array $cuerpo): void
{
    http_response_code($codigo);
    echo json_encode($cuerpo, JSON_UNESCAPED_UNICODE);
    exit;
}

function sb(string $ruta, string $auth = ''): array
{
    $ch = curl_init(WAYA_SUPABASE_URL . $ruta);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT        => 15,
        CURLOPT_HTTPHEADER     => [
            'apikey: ' . WAYA_SERVICE_KEY,
            'Authorization: ' . ($auth !== '' ? $auth : 'Bearer ' . WAYA_SERVICE_KEY),
        ],
    ]);
    $json = json_decode((string) curl_exec($ch), true);
    curl_close($ch);
    return is_array($json) ? $json : [];
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') fin(405, ['error' => 'Método no permitido']);

$cabeceras = function_exists('getallheaders') ? getallheaders() : [];
$auth = '';
foreach ($cabeceras as $k => $v) {
    if (strtolower($k) === 'authorization') { $auth = $v; break; }
}
if ($auth === '') fin(401, ['error' => 'Falta la sesión']);
$quien = sb('/auth/v1/user', $auth);
if (empty($quien['id'])) fin(401, ['error' => 'Sesión no válida']);
$rol = sb('/rest/v1/profiles?select=role&id=eq.' . rawurlencode($quien['id']))[0]['role'] ?? '';
if (!in_array($rol, ['admin', 'encargado'], true)) fin(403, ['error' => 'Sin permiso']);

$in = json_decode(file_get_contents('php://input') ?: '', true) ?: [];
$id = (string) ($in['id'] ?? '');
if (!preg_match('/^[0-9a-f-]{36}$/i', $id)) fin(400, ['error' => 'Cliente no válido']);

$usuario = sb('/auth/v1/admin/users/' . $id);
fin(200, ['ficha' => $usuario['app_metadata']['waya_ficha'] ?? null]);
