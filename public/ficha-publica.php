<?php
/**
 * Ficha de cliente + contrato por ENLACE (wayasurf.com/ficha.html).
 *
 * Para cuando la escuela reserva a mano (WhatsApp, teléfono, en la playa):
 * Víctor manda el enlace, el cliente rellena el mismo formulario que en la web
 * (lib/booking-form.js) y firma el contrato, sin cuenta ni pago.
 *
 * Qué hace:
 *   - Busca al cliente por email en Clientes; si no existe, lo crea (cuenta sin
 *     contraseña conocida y sin enviar correo, igual que cliente-sync.php).
 *   - Completa los huecos de su ficha (nunca pisa datos ya puestos).
 *   - Guarda la firma en el bucket privado "contratos" (como firmar-contrato.php).
 *   - Apunta la ficha en app_metadata.waya_ficha: el panel la muestra en el
 *     cliente y, si luego compra en la web, solo le pedirá firmar.
 *   - Copia por email al cliente y a la escuela.
 *
 * Público (sin sesión): lleva honeypot y límite de envíos por IP.
 */

require_once __DIR__ . '/lib-email.php';
require_once __DIR__ . '/config-secreto.php';

header('Content-Type: application/json; charset=utf-8');

function salir(int $codigo, array $cuerpo): void
{
    http_response_code($codigo);
    echo json_encode($cuerpo, JSON_UNESCAPED_UNICODE);
    exit;
}

/** Petición a Supabase con la service_role. Devuelve [código, json]. */
function sb(string $metodo, string $ruta, $cuerpo = null, array $extra = []): array
{
    $ch = curl_init(WAYA_SUPABASE_URL . $ruta);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT        => 30,
        CURLOPT_CUSTOMREQUEST  => $metodo,
        CURLOPT_HTTPHEADER     => array_merge([
            'apikey: ' . WAYA_SERVICE_KEY,
            'Authorization: Bearer ' . WAYA_SERVICE_KEY,
            'Content-Type: application/json',
        ], $extra),
    ]);
    if ($cuerpo !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, is_string($cuerpo) ? $cuerpo : json_encode($cuerpo, JSON_UNESCAPED_UNICODE));
    $respuesta = (string) curl_exec($ch);
    $codigo = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return [$codigo, json_decode($respuesta, true)];
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') salir(405, ['error' => 'Método no permitido']);

$e = json_decode(file_get_contents('php://input') ?: '', true) ?: [];

// ---- Antispam ----
if (!empty($e['web'])) salir(200, ['ok' => true]);            // honeypot: los bots lo rellenan
$ip = trim(explode(',', $_SERVER['HTTP_X_FORWARDED_FOR'] ?? $_SERVER['REMOTE_ADDR'] ?? '')[0]);
$marca = sys_get_temp_dir() . '/waya-ficha-' . md5($ip);
$envios = array_filter((array) json_decode((string) @file_get_contents($marca), true), fn($t) => $t > time() - 3600);
if (count($envios) >= 6) salir(429, ['error' => 'Demasiados envíos. Prueba en un rato o escríbenos por WhatsApp.']);

// ---- Datos ----
$ficha     = is_array($e['ficha'] ?? null) ? $e['ficha'] : [];
$v         = fn(string $k, int $max = 300) => mb_substr(trim((string) ($ficha[$k] ?? '')), 0, $max);
$email     = strtolower($v('email', 200));
$nombre    = $v('name', 100);
$apellidos = $v('surname', 150);
$documento = $v('id_passport', 50);
$telefono  = $v('phone', 40);
$firmado   = trim((string) ($e['firmado'] ?? ''));
$version   = preg_replace('/[^0-9A-Za-z._-]/', '', (string) ($e['version'] ?? ''));
$idioma    = in_array($e['idioma'] ?? '', ['es', 'en', 'de'], true) ? $e['idioma'] : 'en';
$texto     = strip_tags((string) ($e['contrato_html'] ?? ''), '<h3><p><ol><li><br><strong>');
$texto     = preg_replace('/<(\w+)\s[^>]*>/', '<$1>', $texto);
$respuestas = [];
foreach ((array) ($e['respuestas'] ?? []) as $fila) {
    if (is_array($fila) && count($fila) === 2) $respuestas[] = [mb_substr((string) $fila[0], 0, 200), mb_substr((string) $fila[1], 0, 2000)];
}
$respuestas = array_slice($respuestas, 0, 60);

if (!filter_var($email, FILTER_VALIDATE_EMAIL)) salir(400, ['error' => 'El email no es válido']);
if (mb_strlen($nombre) < 2)    salir(400, ['error' => 'Falta el nombre']);
if (mb_strlen($documento) < 4) salir(400, ['error' => 'Falta el DNI / pasaporte']);
if (mb_strlen($firmado) < 5)   salir(400, ['error' => 'Falta la firma (Signed by)']);
if (!$respuestas)              salir(400, ['error' => 'Falta el formulario']);
if ($version === '' || $texto === '' || empty($e['acepta'])) salir(400, ['error' => 'Falta aceptar el contrato']);

$envios[] = time();
@file_put_contents($marca, json_encode(array_values($envios)));

// ---- Cliente: buscar por email o crear ----
[, $r] = sb('GET', '/rest/v1/profiles?select=id,full_name,last_name,phone,address,weight_kg,height_cm,level&email=eq.' . rawurlencode($email));
$perfil = $r[0] ?? null;
$creado = false;
if ($perfil) {
    $uid = $perfil['id'];
} else {
    [, $alta] = sb('POST', '/auth/v1/admin/users', [
        'email'         => $email,
        'email_confirm' => true,                        // sin correo de verificación
        'password'      => bin2hex(random_bytes(24)),   // nadie la conoce: "he olvidado mi contraseña" si quiere entrar
        'user_metadata' => ['full_name' => $nombre, 'last_name' => $apellidos, 'phone' => $telefono, 'alta_desde' => 'ficha'],
    ]);
    $uid = $alta['id'] ?? null;
    if (!$uid) salir(502, ['error' => 'No se pudo registrar tu ficha. Escríbenos por WhatsApp.']);
    $creado = true;
    usleep(400000);   // el trigger on_auth_user_created crea el perfil
    $perfil = [];
}

// Completar huecos de la ficha (nunca pisar lo que ya hay).
$num = function (string $s): ?float {
    if (!preg_match('/\d+(?:[.,]\d+)?/', $s, $m)) return null;
    return (float) str_replace(',', '.', $m[0]);
};
$altura = $num($v('height'));
if ($altura !== null && $altura < 3) $altura *= 100;             // "1,78" m → 178 cm
$peso   = $num($v('weight'));
$nivel  = preg_match('/^[0-5]$/', $v('level')) ? 'nivel_' . $v('level') : null;
$candidatos = [
    'full_name' => $nombre ?: null,
    'last_name' => $apellidos ?: null,
    'phone'     => $telefono ?: null,
    'address'   => $v('address') ?: null,
    'height_cm' => ($altura && $altura > 30 && $altura < 260) ? round($altura) : null,
    'weight_kg' => ($peso && $peso > 1 && $peso < 300) ? $peso : null,
    'level'     => $nivel,
];
$parche = $creado ? ['email' => $email] : [];
foreach ($candidatos as $k => $val) {
    if ($val !== null && empty($perfil[$k])) $parche[$k] = $val;
}
if ($parche) sb('PATCH', '/rest/v1/profiles?id=eq.' . rawurlencode($uid), $parche, ['Prefer: return=minimal']);

// ---- Guardar la firma (bucket privado) ----
$ahora = gmdate('c');
$registro = [
    'firmado_en'    => $ahora,
    'modo'          => 'enlace',
    'version'       => $version,
    'idioma'        => $idioma,
    'nombre'        => trim("$nombre $apellidos"),
    'documento'     => $documento,
    'firmado'       => $firmado,
    'formulario'    => $respuestas,
    'ficha'         => $ficha,
    'cuenta'        => ['id' => $uid, 'email' => $email, 'creada_ahora' => $creado],
    'ip'            => $ip,
    'navegador'     => substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 300),
    'contrato_html' => $texto,
];
sb('POST', '/storage/v1/bucket', ['id' => 'contratos', 'name' => 'contratos', 'public' => false]);
$ruta = gmdate('Y-m') . '/' . gmdate('Ymd-His') . '-' . substr($uid, 0, 8) . '-' . bin2hex(random_bytes(3)) . '.json';
[$codigo, $res] = sb('POST', '/storage/v1/object/contratos/' . $ruta, json_encode($registro, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT));
if ($codigo >= 300) salir(502, ['error' => 'No se pudo registrar la firma: ' . ($res['message'] ?? $codigo)]);

// ---- Ficha en la cuenta (la lee el panel; y en la web ya solo pedirá firmar) ----
[, $usuario] = sb('GET', '/auth/v1/admin/users/' . rawurlencode($uid));
$previa = $usuario['app_metadata']['waya_ficha'] ?? [];
$firmas = array_slice(array_merge((array) ($previa['firmas'] ?? []), [['fecha' => $ahora, 'registro' => $ruta]]), -30);
sb('PUT', '/auth/v1/admin/users/' . rawurlencode($uid), ['app_metadata' => ['waya_ficha' => [
    'registro'   => $ruta,
    'fecha'      => $ahora,
    'version'    => $version,
    'nombre'     => trim("$nombre $apellidos"),
    'documento'  => $documento,
    'origen'     => 'enlace',
    'respuestas' => $respuestas,
    'firmas'     => $firmas,
]]]);

// ---- Copia por email ----
$fechaLegible = (new DateTime('now', new DateTimeZone('Atlantic/Canary')))->format('d/m/Y H:i');
$filas = '';
foreach ($respuestas as [$p, $rr]) $filas .= waya_dato($p, $rr);
$firma = waya_tabla(
    waya_dato('Signed by', $firmado)
    . waya_dato('Fecha / Date', $fechaLegible . ' (Canarias)')
    . waya_dato('Versión / Version', $version)
);
$cuerpo = '<h3 style="margin:0 0 8px">Surf lesson booking form</h3>' . waya_tabla($filas)
    . '<div style="font-size:13px;line-height:1.5;color:#333;margin-top:16px">' . $texto . '</div>' . $firma;
$asuntos = [
    'es' => 'Tu ficha y contrato firmado — Waya Surf School',
    'en' => 'Your form and signed contract — Waya Surf School',
    'de' => 'Dein Formular und unterschriebener Vertrag — Waya Surf School',
];
waya_enviar_email($email, $asuntos[$idioma], waya_plantilla('Waya Surf School', $cuerpo));
waya_enviar_email(ADMIN_EMAIL, 'Ficha por enlace · ' . trim("$nombre $apellidos") . ($creado ? ' (cliente nuevo)' : ''),
    waya_plantilla('Ficha y contrato recibidos', $cuerpo));

salir(200, ['ok' => true, 'nuevo' => $creado]);
