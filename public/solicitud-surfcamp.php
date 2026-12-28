<?php
/**
 * Solicitud de «Waya Surf Camp» (pack de surf + alojamiento, todo el año).
 *
 * Sin pago online: el cliente manda la solicitud desde waya-surf-camp.html,
 * se guarda en stay_requests y le llega un email a la escuela para confirmar.
 * El precio se RECALCULA aquí con los datos de la BD (stay_packs y
 * accommodation_rooms): lo que mande el navegador no cuenta.
 *
 * Público (sin sesión): honeypot + límite de envíos por IP.
 * Migración: supabase/migrations/0041_waya_surf_camp.sql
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

function sb(string $metodo, string $ruta, $cuerpo = null, array $extra = []): array
{
    $ch = curl_init(WAYA_SUPABASE_URL . $ruta);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT        => 20,
        CURLOPT_CUSTOMREQUEST  => $metodo,
        CURLOPT_HTTPHEADER     => array_merge([
            'apikey: ' . WAYA_SERVICE_KEY,
            'Authorization: Bearer ' . WAYA_SERVICE_KEY,
            'Content-Type: application/json',
        ], $extra),
    ]);
    if ($cuerpo !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($cuerpo, JSON_UNESCAPED_UNICODE));
    $r = (string) curl_exec($ch);
    $c = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return [$c, json_decode($r, true)];
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') salir(405, ['error' => 'Método no permitido']);
$e = json_decode(file_get_contents('php://input') ?: '', true) ?: [];

// ---- Antispam ----
if (!empty($e['web'])) salir(200, ['ok' => true]);
$ip = trim(explode(',', $_SERVER['HTTP_X_FORWARDED_FOR'] ?? $_SERVER['REMOTE_ADDR'] ?? '')[0]);
$marca = sys_get_temp_dir() . '/waya-stay-' . md5($ip);
$envios = array_filter((array) json_decode((string) @file_get_contents($marca), true), fn($t) => $t > time() - 3600);
if (count($envios) >= 6) salir(429, ['error' => 'Demasiadas solicitudes. Escríbenos por WhatsApp.']);

// ---- Datos ----
$txt = fn(string $k, int $max = 200) => mb_substr(trim((string) ($e[$k] ?? '')), 0, $max);
$nombre  = $txt('nombre', 120);
$email   = strtolower($txt('email', 200));
$tel     = $txt('telefono', 40);
$nivel   = $txt('nivel', 40);
$notas   = $txt('notas', 1500);
$llegada = $txt('llegada', 10);
$personas = max(1, min(30, (int) ($e['personas'] ?? 1)));
$idioma  = in_array($e['idioma'] ?? '', ['es', 'en', 'de'], true) ? $e['idioma'] : 'es';
$packId  = preg_match('/^[0-9a-f-]{36}$/i', (string) ($e['pack'] ?? '')) ? $e['pack'] : '';
$roomId  = preg_match('/^[0-9a-f-]{36}$/i', (string) ($e['habitacion'] ?? '')) ? $e['habitacion'] : '';

if (mb_strlen($nombre) < 2) salir(400, ['error' => 'Falta tu nombre']);
if (!filter_var($email, FILTER_VALIDATE_EMAIL)) salir(400, ['error' => 'El email no es válido']);
if (mb_strlen(preg_replace('/\D/', '', $tel)) < 6) salir(400, ['error' => 'Falta un teléfono de contacto']);
if (!$packId) salir(400, ['error' => 'Elige un pack']);
$dt = DateTime::createFromFormat('Y-m-d', $llegada);
if (!$dt || $dt->format('Y-m-d') !== $llegada) salir(400, ['error' => 'Falta la fecha de llegada']);
if ($llegada < date('Y-m-d')) salir(400, ['error' => 'La fecha de llegada ya ha pasado']);

// ---- Precio desde la BD ----
[, $p] = sb('GET', '/rest/v1/stay_packs?select=id,name,nights,lessons,price,active&id=eq.' . $packId);
$pack = $p[0] ?? null;
if (!$pack || !$pack['active']) salir(400, ['error' => 'Ese pack ya no está disponible']);
$noches = (int) $pack['nights'];

$room = null; $acc = null; $precioEstancia = 0.0;
if ($roomId) {
    [, $r] = sb('GET', '/rest/v1/accommodation_rooms?select=id,name,beds,price_per_night,active,accommodation_id,accommodations(id,name,stay_offer,active)&id=eq.' . $roomId);
    $room = $r[0] ?? null;
    $acc = $room['accommodations'] ?? null;
    if (!$room || !$room['active'] || $room['price_per_night'] === null || !$acc || !$acc['active'] || !$acc['stay_offer']) {
        salir(400, ['error' => 'Esa habitación ya no está disponible']);
    }
    $precioEstancia = round((float) $room['price_per_night'] * $noches, 2);
}
$porPersona = round((float) $pack['price'] + $precioEstancia, 2);
$total = round($porPersona * $personas, 2);

$envios[] = time();
@file_put_contents($marca, json_encode(array_values($envios)));

// ---- Guardar ----
$fila = [
    'pack_id' => $pack['id'], 'pack_name' => $pack['name'], 'nights' => $noches,
    'accommodation_id' => $acc['id'] ?? null, 'accommodation_name' => $acc['name'] ?? null,
    'room_id' => $room['id'] ?? null, 'room_name' => $room['name'] ?? null,
    'arrival_date' => $llegada, 'people' => $personas, 'level' => $nivel ?: null,
    'full_name' => $nombre, 'email' => $email, 'phone' => $tel, 'notes' => $notas ?: null, 'lang' => $idioma,
    'price_pack' => (float) $pack['price'], 'price_stay' => $precioEstancia,
    'price_per_person' => $porPersona, 'total' => $total, 'ip' => $ip,
];
[$c, $res] = sb('POST', '/rest/v1/stay_requests', $fila, ['Prefer: return=representation']);
if ($c >= 300) salir(502, ['error' => 'No se pudo enviar la solicitud. Escríbenos por WhatsApp.']);

// ---- Emails ----
$eur = fn($n) => number_format((float) $n, 2, ',', '.') . ' €';
$salida = (clone $dt)->modify("+$noches days")->format('d/m/Y');
$aloj = $room ? ($acc['name'] . ' · ' . $room['name']) : 'Sin alojamiento';
$filas = waya_dato('Pack', $pack['name'] . ' · ' . $noches . ' días · ' . $pack['lessons'] . ' clases')
    . waya_dato('Alojamiento', $aloj)
    . waya_dato('Llegada', $dt->format('d/m/Y') . ' → salida ' . $salida . ' (' . $noches . ' noches)')
    . waya_dato('Personas', (string) $personas)
    . waya_dato('Nivel', $nivel ?: '—')
    . waya_dato('Precio por persona', $eur($pack['price']) . ($room ? ' + ' . $eur($precioEstancia) : '') . ' = ' . $eur($porPersona))
    . waya_dato('Total', $eur($total));
$contacto = waya_dato('Nombre', $nombre) . waya_dato('Email', $email) . waya_dato('Teléfono', $tel)
    . ($notas ? waya_dato('Comentarios', $notas) : '');
$wa = 'https://wa.me/' . preg_replace('/\D/', '', $tel);

waya_enviar_email(ADMIN_EMAIL, 'Solicitud Waya Surf Camp · ' . $nombre . ' · ' . $dt->format('d/m'),
    waya_plantilla('Nueva solicitud de Waya Surf Camp',
        waya_tabla($filas) . '<h3 style="margin:18px 0 6px">Contacto</h3>' . waya_tabla($contacto)
        . '<p style="margin-top:16px"><a href="' . htmlspecialchars($wa) . '">Escribirle por WhatsApp</a> · Gestiónala en el panel → Waya Surf Camp.</p>'));

$asuntos = ['es' => 'Hemos recibido tu solicitud — Waya Surf Camp', 'en' => 'We have received your request — Waya Surf Camp', 'de' => 'Wir haben deine Anfrage erhalten — Waya Surf Camp'];
$intro = [
    'es' => 'Gracias, ' . htmlspecialchars($nombre) . '. Hemos recibido tu solicitud. Revisamos disponibilidad y te confirmamos en breve. Todavía no se ha cobrado nada.',
    'en' => 'Thanks, ' . htmlspecialchars($nombre) . '. We have received your request. We will check availability and confirm shortly. Nothing has been charged yet.',
    'de' => 'Danke, ' . htmlspecialchars($nombre) . '. Wir haben deine Anfrage erhalten, prüfen die Verfügbarkeit und bestätigen in Kürze. Es wurde noch nichts berechnet.',
];
waya_enviar_email($email, $asuntos[$idioma], waya_plantilla('Waya Surf Camp',
    '<p style="margin:0 0 14px">' . $intro[$idioma] . '</p>' . waya_tabla($filas)));

salir(200, ['ok' => true, 'id' => $res[0]['id'] ?? null, 'total' => $total, 'por_persona' => $porPersona]);
