<?php
declare(strict_types=1);

function orderStatusEligible(array $record): bool {
    return ($record['state'] ?? '') === 'completed'
        && ($record['archive']['state'] ?? '') === 'verified'
        && archiveProvider($record) === 'strato'
        && empty($record['archive_test']);
}

function orderStatusCurrent(array $record): bool {
    global $dataDir;
    if (!orderStatusEligible($record) || !empty($record['access_revoked'])) return false;
    $scope = readJson($dataDir.'/scopes/'.$record['scope'].'.json');
    return ($scope['active_id'] ?? '') === $record['id'];
}

function orderStatusDirectory(string $id): string {
    $folder = recordPath($id).'/order-status';
    if (is_link($folder)) abortPortal('Die geschützte Statusablage ist nicht verfügbar.', 503);
    return $folder;
}

function loadOrderStatus(string $id): array {
    $path = orderStatusDirectory($id).'/status.json';
    if (is_link($path)) abortPortal('Die geschützte Statusablage ist nicht verfügbar.', 503);
    $status = readJson($path);
    if (!$status && is_file($path)) abortPortal('Der Auftragsstatus kann nicht gelesen werden.', 503);
    if(is_array($status['schedule']??null))$status['schedule']=array_replace(emptyOrderSchedule(),$status['schedule']);
    return $status;
}

function saveOrderStatus(string $id, array $status): void {
    $dir = orderStatusDirectory($id);
    directory($dir);
    saveJson($dir.'/status.json', $status);
}

function saveOrderStatusChange(string $id, array $status): array {
    $status['revision']++;
    $status['updated_at'] = gmdate(DATE_ATOM);
    saveOrderStatus($id, $status);
    return $status;
}

function emptyOrderSchedule(): array {
    return [
        'advance_received' => false,
        'ordered_on' => '',
        'delivery_week' => '',
        'delivery_date' => '',
        'delivery_time' => '',
        'installation_date' => '',
        'installation_time' => '',
    ];
}

// Owner-only planning override. Historical records use payment-gated automation.
function orderPlanningMode(array $status): string {
    $mode=$status['planning_mode']??'auto';
    return in_array($mode,['auto','include','exclude'],true)?$mode:'auto';
}

// Only called with the same scope and record locks that protect the archive.
function initializeOrderStatus(array $record): array {
    $id = $record['id'];
    $status = loadOrderStatus($id);
    if ($status || !orderStatusCurrent($record)) return $status;
    $status = [
        'customer_secret' => bin2hex(random_bytes(32)),
        'insurer_secret' => '',
        'schedule' => emptyOrderSchedule(),
        'files' => [],
        'revision' => 1,
        'created_at' => gmdate(DATE_ATOM),
        'updated_at' => gmdate(DATE_ATOM),
    ];
    saveOrderStatus($id, $status);
    return $status;
}

function orderStatusAfterArchive(array $record): void {
    if (!orderStatusEligible($record)) return;
    try {
        initializeOrderStatus($record);
    } catch (Throwable) {
        error_log('Sichtwerk portal: Auftragsstatus konnte nach Archivierung nicht angelegt werden.');
        // The owner can initialize the status later without repeating the signature.
    }
}

function orderStatusVisibleToOwner(array $record): bool {
    if (!orderStatusEligible($record)) return false;
    return orderStatusCurrent($record) || is_file(recordPath($record['id']).'/order-status/status.json');
}

// Read-only owner summary: acceptance is recorded when the signed acceptance reaches
// the portal, independently of later archival. Only verified AGB editions qualify.
// Offer validity is separate from link access. Never change frozen contract data.
function overviewOfferDate(string $value): ?string {
    if (!preg_match('/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/D', $value, $m)
        || !checkdate((int)$m[2], (int)$m[1], (int)$m[3])) return null;
    return sprintf('%04d-%02d-%02d', $m[3], $m[2], $m[1]);
}

function overviewOfferValidity(array $record, bool $knownAgb): array {
    $unknown = ['offer_date'=>null, 'offer_valid_until'=>null, 'offer_validity_basis'=>null];
    if (!in_array($record['state'] ?? '', ['active','insurance_pending'], true) || !empty($record['archive_test'])) return $unknown;
    $checkout = $record['checkout'] ?? [];
    if (($checkout['version'] ?? null) !== 2 || !preg_match('/^[a-f0-9]{64}$/D', (string)($record['sha256'] ?? '')) || !hash_equals((string)$record['sha256'], (string)($checkout['source_sha256'] ?? ''))
        || empty($checkout['source_pages'][0]['text'])) return $unknown;
    $pages = $checkout['source_pages'];
    $first = implode("\n", array_slice(explode("\n", $pages[0]['text']), 0, 40));
    $datePattern = '(\d{1,2}\.\d{1,2}\.\d{4})(?!\d)';
    preg_match_all('/\bAngebots[\s-]*datum\s*:?\s*'.$datePattern.'/iu', $first, $dates);
    if (!$dates[1]) preg_match_all('/(?:^|\n)\s*Datum\s*:?\s*'.$datePattern.'/iu', $first, $dates);
    $dateValues = array_unique(array_map('overviewOfferDate', $dates[1]));
    $offerDate = count($dateValues) === 1 ? reset($dateValues) : null;
    $unknown['offer_date'] = $offerDate;

    $text = implode("\n", array_column($pages, 'text'));
    $text = str_replace("\u{00AD}", '', $text);
    $flat = preg_replace('/\s+/u', ' ', $text) ?? '';
    // Explicit date / duration wins over the AGB default. Ambiguities are not guessed.
    $label = '(?:Angebotsgültigkeit|Gültigkeit\s+des\s+Angebots|Annahmefrist|Bindefrist)';
    $dateLabel = '(?:'.$label.'\s*:?\s*(?:bis\s*)?|(?:Angebot\s+(?:ist\s+)?(?:gültig|bindend)\s+bis\s*)|(?:Gültig(?:keit)?\s+bis\s*))';
    preg_match_all('/'.$dateLabel.'(?:zum\s+|einschließlich\s+)?\s*:?\s*'.$datePattern.'/iu', $flat, $explicit);
    $explicitDates = array_unique(array_map('overviewOfferDate', $explicit[1]));
    preg_match_all('/(?:'.$label.'\s*:?\s*(?:für\s+)?(\d{1,3})\s*(?:Kalender\s*|Werk\s*)?Tage\b|\bAngebot\s+(?:ist\s+)?(?:für\s+)?(\d{1,3})\s*(?:Kalender\s*|Werk\s*)?Tage\s+(?:gültig|bindend)\b|\bAngebot\s+(?:ist\s+)?(?:gültig|bindend)\s+für\s+(\d{1,3})\s*(?:Kalender\s*|Werk\s*)?Tage\b)/iu', $flat, $durations, PREG_SET_ORDER);
    $days = [];
    foreach ($durations as $match) {
        if (preg_match('/Werk\s*Tage/iu', $match[0])) return $unknown;
        foreach (array_slice($match, 1) as $v) if ($v !== '') $days[] = (int)$v;
    }
    $days = array_unique($days);
    if (preg_match('/\b(?:freibleibend|unverbindlich|solange\s+Vorrat)\b/iu', $flat)) return $unknown;
    if ($explicitDates) {
        if (count($explicitDates) !== 1 || !($until = reset($explicitDates)) || ($offerDate && $until < $offerDate) || $days) return $unknown;
        return ['offer_date'=>$offerDate, 'offer_valid_until'=>$until, 'offer_validity_basis'=>'pdf_date'];
    }
    if (!$offerDate) return $unknown;
    if ($days) {
        if (count($days) !== 1 || ($n = reset($days)) < 1 || $n > 366) return $unknown;
        $basis = 'pdf_days';
    } else {
        if (!$knownAgb || preg_match('/'.$label.'|\bgültig(?:keit)?\s+(?:bis|für)\b|\bAngebot\s+(?:ist\s+)?[^.\n]{0,50}\b(?:gültig|bindend)\b/iu', $flat)) return $unknown;
        $n = 30;
        $basis = 'agb_default';
    }
    $until = (new DateTimeImmutable($offerDate, new DateTimeZone('Europe/Berlin')))->modify('+'.$n.' days')->format('Y-m-d');
    return ['offer_date'=>$offerDate, 'offer_valid_until'=>$until, 'offer_validity_basis'=>$basis];
}

function overviewKnownAgb(array $record): bool {
    $agb = null;
    foreach ($record['attachments'] ?? [] as $file) if (($file['role'] ?? '') === 'agb') { $agb = $file; break; }
    $known = [
        '737d9629aca0f4b8f0a8fd0bf879bab39e56e7e00768a9a8eaa921bf9f4279ce',
        'afe488f3da5b9835adf8c5cc27e5b8b1a53f072667b3ee975a80e9fb596fda8a',
        'd43d3b6dfb9d2d2ec0c92eb0bc4ee9d60afd041f8b3570c8edfc2ce52cf0d3f2',
    ];
    return in_array($agb['sha256'] ?? '', $known, true);
}

// Calendar for the business location (Steinbach am Wald), matching the existing
// waiting-period display. This is a conservative technical acceptance cutoff,
// not a decision about an individual contract or a different applicable place.
function offerNonWorkingDay(DateTimeImmutable $date): bool {
    if ((int)$date->format('N') >= 6 || in_array($date->format('m-d'), ['01-01','01-06','05-01','08-15','10-03','11-01','12-25','12-26'], true)) return true;
    $y = (int)$date->format('Y');$a=$y%19;$b=intdiv($y,100);$c=$y%100;$d=intdiv($b,4);$e=$b%4;$f=intdiv($b+8,25);$g=intdiv($b-$f+1,3);$h=(19*$a+$b-$d-$g+15)%30;$i=intdiv($c,4);$k=$c%4;$l=(32+2*$e+2*$i-$h-$k)%7;$m=intdiv($a+11*$h+22*$l,451);$n=$h+$l-7*$m+114;
    $easter=$date->setDate($y,intdiv($n,31),$n%31+1)->setTime(0,0);
    return in_array((int)$easter->diff($date->setTime(0,0))->format('%r%a'),[-2,1,39,50,60],true);
}
function offerAcceptanceDeadline(array $record): ?string {
    $validity=overviewOfferValidity($record,overviewKnownAgb($record));
    if (!$validity['offer_valid_until']) return null;
    $date=new DateTimeImmutable($validity['offer_valid_until'],new DateTimeZone('Europe/Berlin'));
    while (offerNonWorkingDay($date)) $date=$date->modify('+1 day');
    return $date->format('Y-m-d');
}
function offerAcceptanceClosed(array $record, ?string $today=null): bool {
    $end=offerAcceptanceDeadline($record);
    return $end!==null&&($today??(new DateTimeImmutable('now',new DateTimeZone('Europe/Berlin')))->format('Y-m-d'))>$end;
}
function requireOfferAcceptanceOpen(array $record): void {
    if (offerAcceptanceClosed($record)) abortPortal('Die hinterlegte Angebotsgültigkeit ist abgelaufen. Das Angebot bleibt einsehbar. Bitte Sichtwerk um eine neue Freigabe bitten.',409,'offer_validity_ended');
}

function recordOverviewFields(array $record): array {
    $knownAgb = overviewKnownAgb($record);
    $status = orderStatusVisibleToOwner($record) ? loadOrderStatus($record['id']) : [];
    return [
        'accepted_at' => $record['completion']['accepted_at'] ?? null,
        'signature_date' => $record['completion']['date'] ?? null,
        'archive_test' => !empty($record['archive_test']),
        'minimum_wait_days' => $knownAgb ? 14 : null,
        'ordered_on' => $status['schedule']['ordered_on'] ?? '',
        'order_status_active' => !empty($status) && empty($status['closed_at']) && orderStatusCurrent($record),
        'order_schedule' => $status['schedule'] ?? emptyOrderSchedule(),
        'order_planning_mode' => orderPlanningMode($status),
        'order_schedule_revision' => $status['revision'] ?? 0,
        'invoice_deadlines' => ownerInvoiceDeadlines($status),
        'customer_mail_sent' => empty($record['archive_test']) && (!empty($record['offer_email_sent_at'])
            || ($record['customer_copy']['state'] ?? '') === 'submitted'),
        'order_status_closed' => !empty($status['closed_at']),
        'deletion' => recordDeletionPlan($record),
        'link_permanent' => permanentOfferLink($record),
        'acceptance_deadline' => offerAcceptanceDeadline($record),
    ] + overviewOfferValidity($record, $knownAgb);
}

function orderStatusHasInsurer(array $record): bool {
    return !empty($record['insurance']['receipt']);
}

function orderStatusFiles(array $status, ?string $audience = null): array {
    $files = [];
    foreach ($status['files'] ?? [] as $file) {
        if ($audience !== null && $file['audience'] !== $audience) continue;
        $files[] = array_intersect_key($file, array_flip(['id','name','kind','audience','uploaded_at','due_date'])) + [
            'paid' => $file['kind'] === 'advance'
                ? ($status['schedule']['advance_received'] ?? false) === true
                : ($file['paid'] ?? false) === true,
        ];
    }
    return array_reverse($files);
}

// Owner-only payment information. Manual entries have no customer-downloadable file.
function ownerInvoiceDeadlines(array $status): array {
    $entries = [];
    foreach (['files', 'payment_items'] as $source) {
        foreach ($status[$source] ?? [] as $file) {
            $entries[] = array_intersect_key($file, array_flip(['id','name','kind','audience','due_date'])) + [
                'paid' => $file['kind'] === 'advance'
                    ? ($status['schedule']['advance_received'] ?? false) === true
                    : ($file['paid'] ?? false) === true,
                'reminded_on' => $file['reminded_on'] ?? '',
                'reminder_due_date' => $file['reminder_due_date'] ?? '',
                'internal_only' => $source === 'payment_items',
            ];
        }
    }
    return array_reverse($entries);
}

function ownerOrderStatusView(array $record, array $status): array {
    $closed = !empty($status['closed_at']);
    $active = !$closed && orderStatusCurrent($record);
    $tokens = [];
    if ($active) {
        $tokens['customer'] = $record['id'].'.'.$status['customer_secret'];
        if (!empty($status['insurer_secret'])) {
            $tokens['insurer'] = $record['id'].'.'.$status['insurer_secret'];
        }
    }
    $schedule=$status['schedule']??emptyOrderSchedule();
    // Older, already-open owner editors iterate the schedule keys as form fields.
    // Keep their response compatible until they reload the new editor.
    if(($_SERVER['HTTP_X_ORDER_SCHEDULE_VERSION']??'')!=='2')unset($schedule['delivery_time']);
    return [
        'active' => $active,
        'closed' => $closed,
        'deletion' => recordDeletionPlan($record),
        'cleanup_pending' => ($status['cleanup_pending'] ?? false) === true,
        'tokens' => $tokens,
        'schedule' => $schedule,
        'planning_mode' => orderPlanningMode($status),
        'files' => orderStatusFiles($status),
        'invoice_deadlines' => ownerInvoiceDeadlines($status),
        'revision' => $status['revision'] ?? 0,
        'insurance' => orderStatusHasInsurer($record),
        'claim_number' => $record['insurance']['receipt']['claim_number'] ?? '',
        'customer_name' => $record['customer_name'],
        'updated_at' => $status['updated_at'] ?? null,
    ];
}

function parseOrderDate(mixed $date): string {
    if ($date === '') return '';
    if (!is_string($date) || !preg_match('/^\d{4}-\d{2}-\d{2}$/D', $date)) {
        abortPortal('Bitte ein gültiges Datum angeben.');
    }
    $parsed = DateTimeImmutable::createFromFormat('!Y-m-d', $date);
    if (!$parsed || $parsed->format('Y-m-d') !== $date || substr($date, 0, 4) === '0000') {
        abortPortal('Bitte ein gültiges Datum angeben.');
    }
    return $date;
}

function parseOrderSchedule(array $input, bool $insurance, array $previous = []): array {
    $week = $input['delivery_week'] ?? '';
    if ($week !== '') {
        if (!is_string($week) || !preg_match('/^([1-9]\d{3})-W(0[1-9]|[1-4]\d|5[0-3])$/D', $week, $parts)) {
            abortPortal('Bitte eine gültige Lieferwoche mit Jahr angeben.');
        }
        if ((new DateTimeImmutable())->setISODate((int)$parts[1], (int)$parts[2])->format('o-\WW') !== $week) {
            abortPortal('Diese Kalenderwoche gibt es in diesem Jahr nicht.');
        }
    }
    $delivery = parseOrderDate($input['delivery_date'] ?? '');
    // Preserve the saved time when a legacy editor updates unchanged delivery
    // dates without knowing the new field; an explicit blank clears it.
    $deliveryTime = array_key_exists('delivery_time',$input)?$input['delivery_time']:(($previous['delivery_date']??'')===$delivery?($previous['delivery_time']??''):'');
    if ($deliveryTime !== '' && (!$delivery || !is_string($deliveryTime) || !preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/D',$deliveryTime))) {
        abortPortal('Bitte eine gültige Lieferuhrzeit mit Liefertermin angeben.');
    }
    $installation = parseOrderDate($input['installation_date'] ?? '');
    $time = $input['installation_time'] ?? '';
    if ($time !== '' && (!$installation || !is_string($time) || !preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/D', $time))) {
        abortPortal('Bitte eine gültige Montageuhrzeit mit Datum angeben.');
    }
    return [
        'advance_received' => !$insurance && ($input['advance_received'] ?? false) === true,
        'ordered_on' => parseOrderDate($input['ordered_on'] ?? ''),
        'delivery_week' => $week,
        'delivery_date' => $delivery,
        'delivery_time' => $deliveryTime,
        'installation_date' => $installation,
        'installation_time' => $time,
    ];
}

function checkOrderInvoice(array $upload): array {
    $name = cleanText(basename(str_replace('\\', '/', (string)($upload['name'] ?? ''))), 180);
    if (strtolower(pathinfo($name, PATHINFO_EXTENSION)) !== 'xml') return checkUpload($upload, true);
    if (($upload['error'] ?? -1) !== UPLOAD_ERR_OK || !is_uploaded_file($upload['tmp_name'] ?? '')) {
        abortPortal('Die E-Rechnung konnte nicht hochgeladen werden.');
    }
    $tmp = $upload['tmp_name'];
    $size = filesize($tmp);
    if (!$size || $size > 20 * 1024 * 1024) abortPortal('Eine Rechnung darf höchstens 20 MB groß sein.');
    if (!class_exists('DOMDocument')) abortPortal('XML-Rechnungen benötigen die XML-Erweiterung des Webspaces.', 503);
    $doc = new DOMDocument();
    $valid = $doc->load($tmp, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING);
    $root = $doc->documentElement;
    $invoiceRoots = [
        'Invoice' => 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
        'CreditNote' => 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2',
        'CrossIndustryInvoice' => 'urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100',
    ];
    if (!$valid || $doc->doctype || !$root || ($invoiceRoots[$root->localName] ?? null) !== $root->namespaceURI
        || !isset($invoiceRoots[$root->localName])) {
        abortPortal('Bitte die Originaldatei einer XML-E-Rechnung oder eine PDF hochladen.');
    }
    return ['name'=>$name,'mime'=>'application/xml','size'=>$size,'sha256'=>hash_file('sha256',$tmp),'tmp'=>$tmp];
}

function orderStatusInvoicePath(string $id, string $fileId): string {
    if (!preg_match('/^[a-f0-9]{32}$/D', $fileId)) abortPortal('Diese Rechnung ist nicht verfügbar.', 404);
    $dir = orderStatusDirectory($id).'/files';
    if (is_link($dir)) abortPortal('Die geschützte Rechnungsablage ist nicht verfügbar.', 503);
    return $dir.'/'.$fileId;
}

function addOrderStatusInvoice(array $record, array $status, array $input, array $upload): array {
    $insurance = orderStatusHasInsurer($record);
    $audience = $input['audience'] ?? '';
    $kind = $input['kind'] ?? '';
    if (!in_array($audience, ['customer','insurer'], true) || ($audience === 'insurer' && !$insurance)) {
        abortPortal('Bitte den Empfänger dieser Rechnung auswählen.');
    }
    if (!in_array($kind, ['advance','interim','invoice','final'], true) || ($insurance && $kind === 'advance')) {
        abortPortal('Bitte eine zum Auftrag passende Rechnungsart auswählen.');
    }
    $dueDate = parseOrderDate($input['due_date'] ?? '');
    $file = checkOrderInvoice($upload);
    $total = $file['size'];
    foreach ($status['files'] as $index => $existing) {
        if ($existing['audience'] === $audience && $existing['kind'] === $kind && hash_equals($existing['sha256'], $file['sha256'])) {
            $previous = $existing['due_date'] ?? '';
            if ($dueDate !== '' && $previous !== $dueDate) {
                if ($previous !== '') abortPortal('Diese Rechnung ist schon bereitgestellt. Bitte die Fälligkeit bei der vorhandenen Datei ändern.', 409);
                $status['files'][$index]['due_date'] = $dueDate;
                return saveOrderStatusChange($record['id'], $status);
            }
            return $status;
        }
        $total += $existing['size'];
    }
    if ($total > 60 * 1024 * 1024 || count($status['files']) >= 12) {
        abortPortal('Bitte höchstens zwölf Rechnungsdateien mit insgesamt 60 MB pro Auftrag bereitstellen.');
    }
    $fileId = bin2hex(random_bytes(16));
    $path = orderStatusInvoicePath($record['id'], $fileId);
    directory(dirname($path));
    if (!move_uploaded_file($file['tmp'], $path)) abortPortal('Die Rechnung konnte nicht gespeichert werden.', 503);
    try {
        if (filesize($path) !== $file['size'] || !hash_equals($file['sha256'], hash_file('sha256', $path))) {
            abortPortal('Die gespeicherte Rechnung konnte nicht geprüft werden.', 503);
        }
        unset($file['tmp']);
        $status['files'][] = $file + ['id'=>$fileId,'audience'=>$audience,'kind'=>$kind,'uploaded_at'=>gmdate(DATE_ATOM),'due_date'=>$dueDate];
        if ($audience === 'insurer' && empty($status['insurer_secret'])) {
            $status['insurer_secret'] = bin2hex(random_bytes(32));
        }
        return saveOrderStatusChange($record['id'], $status);
    } catch (Throwable $error) {
        if (is_file($path)) unlink($path);
        throw $error;
    }
}

function updateOrderInvoiceDueDate(array $record, array $status, array $input): array {
    $fileId = $input['file_id'] ?? '';
    if (!is_string($fileId) || !preg_match('/^[a-f0-9]{32}$/D', $fileId)) {
        abortPortal('Diese Rechnung ist nicht verfügbar.', 404);
    }
    if (!array_key_exists('due_date', $input)) abortPortal('Bitte ein Fälligkeitsdatum angeben oder das Feld leeren.');
    $dueDate = parseOrderDate($input['due_date']);
    foreach (['files','payment_items'] as $source) {
        $index = array_search($fileId, array_column($status[$source] ?? [], 'id'), true);
        if ($index === false) continue;
        $file = $status[$source][$index];
        $previous = $file['due_date'] ?? '';
        $previousPaid = ($file['paid'] ?? false) === true;
        $paid = $previousPaid;
        if (array_key_exists('paid', $input)) {
            if ($file['kind'] === 'advance' || !is_bool($input['paid']))
                abortPortal('Bitte einen gültigen Zahlungseingang angeben.');
            $paid = $input['paid'];
            if ($previousPaid !== $paid && ($input['previous_paid'] ?? null) !== $previousPaid)
                abortPortal('Der Zahlungseingang wurde bereits geändert. Bitte den Auftragsstatus erneut öffnen.', 409);
        }
        $previousReminded = $file['reminded_on'] ?? '';
        $previousExtended = $file['reminder_due_date'] ?? '';
        $reminded = $previousReminded;
        $extended = $previousExtended;
        if (array_key_exists('reminded_on', $input) || array_key_exists('reminder_due_date', $input)) {
            $reminded = parseOrderDate($input['reminded_on'] ?? '');
            $extended = parseOrderDate($input['reminder_due_date'] ?? '');
            if (($reminded === '') !== ($extended === '') || ($reminded !== '' && $extended < $reminded))
                abortPortal('Bitte Mahndatum und neue Zahlungsfrist vollständig und chronologisch eintragen.');
            if (($reminded !== $previousReminded || $extended !== $previousExtended)
                && (($input['previous_reminded_on'] ?? null) !== $previousReminded || ($input['previous_reminder_due_date'] ?? null) !== $previousExtended))
                abortPortal('Die Mahnung wurde bereits geändert. Bitte den Auftragsstatus erneut öffnen.', 409);
        }
        if ($previous === $dueDate && $previousPaid === $paid && $reminded === $previousReminded && $extended === $previousExtended) return $status;
        if ($previous !== $dueDate && ($input['previous_due_date'] ?? null) !== $previous) {
            abortPortal('Die Fälligkeit wurde bereits geändert. Bitte den Auftragsstatus erneut öffnen.', 409);
        }
        $status[$source][$index]['due_date'] = $dueDate;
        if ($previousPaid !== $paid) $status[$source][$index]['paid'] = $paid;
        if ($reminded !== $previousReminded || $extended !== $previousExtended) {
            $status[$source][$index]['reminded_on'] = $reminded;
            $status[$source][$index]['reminder_due_date'] = $extended;
        }
        return saveOrderStatusChange($record['id'], $status);
    }
    abortPortal('Diese Rechnung ist hier nicht verfügbar.', 404);
}

function addInternalInvoiceDeadline(array $record, array $status, array $input): array {
    $kind = $input['kind'] ?? '';
    $audience = $input['audience'] ?? '';
    $insurance = orderStatusHasInsurer($record);
    if (!in_array($kind, ['advance','interim','invoice','final'], true) || ($insurance && $kind === 'advance')
        || !in_array($audience, ['customer','insurer'], true) || (!$insurance && $audience !== 'customer'))
        abortPortal('Bitte Rechnungsart und Empfänger passend zum Auftrag auswählen.');
    $dueDate = parseOrderDate($input['due_date'] ?? '');
    if ($dueDate === '') abortPortal('Bitte das tatsächliche Fälligkeitsdatum der Rechnung eintragen.');
    $name = cleanText($input['name'] ?? '', 100);
    if ($name === '') $name = 'Intern erfasst';
    $items = $status['payment_items'] ?? [];
    foreach ($items as $item) {
        if ($item['kind'] === $kind && $item['audience'] === $audience && $item['name'] === $name && $item['due_date'] === $dueDate) return $status;
    }
    if (count($items) >= 30) abortPortal('Bitte vorhandene interne Rechnungseinträge prüfen.');
    $items[] = ['id'=>bin2hex(random_bytes(16)), 'kind'=>$kind, 'audience'=>$audience,
        'name'=>$name, 'due_date'=>$dueDate, 'paid'=>false];
    $status['payment_items'] = $items;
    return saveOrderStatusChange($record['id'], $status);
}

function removeInternalInvoiceDeadline(array $record, array $status, array $input): array {
    if (($input['confirmed'] ?? false) !== true) abortPortal('Bitte das Entfernen bestätigen.');
    foreach ($status['payment_items'] ?? [] as $index => $item) {
        if ($item['id'] !== ($input['file_id'] ?? null)) continue;
        array_splice($status['payment_items'], $index, 1);
        return saveOrderStatusChange($record['id'], $status);
    }
    abortPortal('Dieser interne Rechnungseintrag ist nicht verfügbar.', 404);
}

function closeOrderStatus(string $id, array $status, array $input): array {
    if (($input['confirmed'] ?? false) !== true) abortPortal('Bitte das Schließen bestätigen.');
    if (empty($status['closed_at'])) {
        // Revoke both links durably before deleting any file.
        $status = [
            'closed_at' => gmdate(DATE_ATOM),
            'cleanup_pending' => true,
            'revision' => ($status['revision'] ?? 0) + 1,
        ];
        saveOrderStatus($id, $status);
    }
    if (($status['cleanup_pending'] ?? false) === true) {
        try {
            removePrivateRecordTree(orderStatusDirectory($id).'/files');
            $finished = $status;
            $finished['cleanup_pending'] = false;
            saveOrderStatus($id, $finished);
            return $finished;
        } catch (Throwable) {
            error_log('Sichtwerk portal: Rechnungskopien aus geschlossenem Status konnten nicht vollständig entfernt werden.');
        }
    }
    return $status;
}

function handleOwnerOrderStatus(string $action, array $input, array $upload = []): array {
    $id = is_string($input['id'] ?? null) ? $input['id'] : '';
    $record = recordById($id);
    lockPortal('scope:'.$record['scope']);
    lockPortal('record:'.$id);
    $record = recordById($id);
    if (!orderStatusVisibleToOwner($record)) abortPortal('Der Auftragsstatus setzt eine bestätigte STRATO-Archivierung voraus.', 409);
    $status = initializeOrderStatus($record);
    if ($action === 'order-status-close') {
        $auto = ($input['retention_checked'] ?? false) === true;
        if ($auto && empty($status['closed_at'])) {
            foreach (ownerInvoiceDeadlines($status) as $file) if (!$file['paid'])
                abortPortal('Für die automatische Löschung bitte alle offenen Rechnungseinträge als bezahlt kennzeichnen.', 409);
        }
        $status = closeOrderStatus($id, $status, $input);
        if ($auto) $record = approveRecordDeletion($record, 'closed');
        return ownerOrderStatusView($record, $status);
    }
    if ($action === 'order-status-owner') return ownerOrderStatusView($record, $status);
    if (!orderStatusCurrent($record) || !empty($status['closed_at'])) {
        abortPortal('Dieser Auftragsstatus ist geschlossen.', 410);
    }
    if ($action === 'order-status-invoice') {
        return ownerOrderStatusView($record, addOrderStatusInvoice($record, $status, $input, $upload));
    }
    if ($action === 'order-status-invoice-due') {
        return ownerOrderStatusView($record, updateOrderInvoiceDueDate($record, $status, $input));
    }
    if ($action === 'order-status-payment-add') {
        return ownerOrderStatusView($record, addInternalInvoiceDeadline($record, $status, $input));
    }
    if ($action === 'order-status-payment-remove') {
        return ownerOrderStatusView($record, removeInternalInvoiceDeadline($record, $status, $input));
    }
    if (($input['revision'] ?? null) !== $status['revision']) {
        abortPortal('Der Stand wurde bereits geändert. Bitte den Auftragsstatus erneut öffnen.', 409);
    }
    if ($action === 'order-status-planning') {
        $mode=$input['mode']??null;
        if(!in_array($mode,['auto','include','exclude'],true))abortPortal('Ungültige Montageplanungs-Auswahl.');
        if($mode==='include'&&empty($status['schedule']['delivery_week'])&&empty($status['schedule']['delivery_date']))
            abortPortal('Bitte zuerst die Lieferwoche oder den Liefertermin im Auftragsstatus speichern.');
        if(orderPlanningMode($status)!==$mode){$status['planning_mode']=$mode;$status=saveOrderStatusChange($id,$status);}
        return ownerOrderStatusView($record,$status);
    }
    if (!is_array($input['schedule'] ?? null)) abortPortal('Bitte gültige Terminangaben senden.');
    $schedule = parseOrderSchedule($input['schedule'], orderStatusHasInsurer($record),$status['schedule']);
    if ($status['schedule'] !== $schedule) {
        $status['schedule'] = $schedule;
        $status = saveOrderStatusChange($id, $status);
    }
    return ownerOrderStatusView($record, $status);
}

function orderStatusInvalid(): never {
    abortPortal('Dieser Statuslink ist geschlossen oder ungültig.', 410, 'status_link_closed');
}

function orderStatusAccess(string $token, bool $write = false): array {
    if (!preg_match('/^([a-f0-9]{64})\.([a-f0-9]{64})$/D', $token, $parts)) orderStatusInvalid();
    [, $id, $secret] = $parts;
    $record = readJson(recordPath($id).'/record.json');
    if (!$record) orderStatusInvalid();
    lockPortal('scope:'.$record['scope'], LOCK_SH);
    lockPortal('record:'.$id, $write ? LOCK_EX : LOCK_SH);
    $record = readJson(recordPath($id).'/record.json');
    if (!$record || !orderStatusCurrent($record)) orderStatusInvalid();
    $status = loadOrderStatus($id);
    if (!$status || !empty($status['closed_at'])) orderStatusInvalid();
    if (hash_equals($status['customer_secret'], $secret)) return [$record, $status, 'customer'];
    if (!empty($status['insurer_secret']) && hash_equals($status['insurer_secret'], $secret)) {
        return [$record, $status, 'insurer'];
    }
    orderStatusInvalid();
}

// Signed insurance documents were part of the same customer's frozen offer.
function orderSignedAttachments(array $record): array {
    if (empty($record['insurance']) || empty($record['archive']['bundle'])) return [];
    return array_values(array_filter($record['attachments'], static fn($f) =>
        in_array($f['role'] ?? '', ['abtretung','versichererzusage'], true)
        && preg_match('/^[a-f0-9]{32}$/D', $f['id'] ?? '') === 1
        && isset($record['archive']['bundle']['asset-'.$f['id']])));
}

function publicOrderStatus(array $record, array $status, string $audience): array {
    $view = ['audience'=>$audience,'files'=>orderStatusFiles($status, $audience)];
    if ($audience === 'insurer') {
        $view['claim_number'] = $record['insurance']['receipt']['claim_number'] ?? '';
    } else {
        $view['schedule'] = $status['schedule'];
        $view['offer_copy'] = orderDocumentMode($record);
        if(!empty($record['visit_ref'])){require_once __DIR__.'/visit.php';$view['visit_confirmation']=visitRefPublic($record);}
        $view['signed_attachments'] = array_map(fn($f) => ['id'=>'signed-'.$f['id'],'name'=>$f['name'],'role'=>$f['role']], orderSignedAttachments($record));
    }
    return $view;
}

function orderStatusDownload(array $record, array $status, string $audience, string $requested): never {
    if($requested==='visit-confirmation'&&$audience==='customer'){require_once __DIR__.'/visit.php';visitRefDownload($record);}
    if ($requested === 'signed-offer' && $audience === 'customer') {
        downloadFile(ownerSignedPath($record), 'Unterschriebenes_Angebot.pdf', 'application/pdf');
    }
    if ($audience === 'customer' && str_starts_with($requested, 'signed-')) {
        foreach (orderSignedAttachments($record) as $f) {
            if ($requested !== 'signed-'.$f['id']) continue;
            ownerSignedPath($record);
            downloadFile(portalAssetPath($record, 'asset-'.$f['id']), $f['name'], 'application/pdf');
        }
    }
    foreach ($status['files'] as $file) {
        if ($file['audience'] !== $audience || !hash_equals($file['id'], $requested)) continue;
        $path = orderStatusInvoicePath($record['id'], $file['id']);
        if (is_link($path) || !is_file($path) || filesize($path) !== $file['size']
            || !hash_equals($file['sha256'], hash_file('sha256', $path))) {
            abortPortal('Diese Rechnung konnte nicht geprüft werden.', 503);
        }
        downloadFile($path, $file['name'], $file['mime']);
    }
    abortPortal('Diese Rechnung ist hier nicht verfügbar.', 404);
}


// Read only while the signing request holds the record lock. A completed signing
// link cannot be used later to look up a status token.
function firstStatusResult(array $r): array {
    $result = archiveResult($r);
    if (!orderStatusCurrent($r)) return $result;
    $status = loadOrderStatus($r['id']);
    if (empty($status['customer_secret']) || !empty($status['closed_at'])) return $result;
    return $result + ['customer_status_token'=>$r['id'].'.'.$status['customer_secret'],
                      'offer_copy'=>orderDocumentMode($r)];
}

function orderDocumentMode(array $r): string {
    $size = ($r['archive']['files']['signed']['size'] ?? 0);
    if ($size > 11 * 1024 * 1024) return 'download';
    $full = ($r['customer_copy']['state'] ?? '') === 'manual_required'
        && customerCopyMethod($r) === 'whatsapp'
        && $size + array_sum(array_column($r['attachments'], 'size')) <= 11 * 1024 * 1024;
    return $full ? 'full' : 'signed';
}

function emailOrderDocument(array $r, array $status, array $input): array {
    $to = checkoutEmail($input['email'] ?? null);
    if ($to !== ($input['confirmation'] ?? null)) abortPortal('Die E-Mail-Adressen stimmen nicht überein.');
    $mode = orderDocumentMode($r);
    if ($mode === 'download' || ($input['mode'] ?? '') !== $mode)
        abortPortal('Die verfügbaren Unterlagen haben sich geändert. Bitte den Auftragsstatus erneut öffnen.', 409);
    $now = time();
    $attempts = array_values(array_filter($status['copy_mail_attempts'] ?? [], fn($t) => $t > $now - 86400));
    if (count($attempts) >= 5 || ($attempts && end($attempts) > $now - 60))
        abortPortal('Bitte später erneut versuchen. Sie können das Angebot jederzeit über Ihren aktiven Statuslink herunterladen.', 429);
    $path = ownerSignedPath($r);
    $files = [['path'=>$path, 'name'=>'Unterschriebenes_Angebot.pdf', 'mime'=>'application/pdf']];
    $body = 'Anbei erhalten Sie auf Ihren Wunsch Ihr unterschriebenes Angebot. Bitte speichern Sie die PDF für Ihre Unterlagen.';
    if ($mode === 'full') {
        $files = customerCopyFiles($r);
        $body = customerCopyMailBody($r);
    }
    $settings = completionNotificationSettings();
    $from = CUSTOMER_COPY_SENDER;
    $message = ['from'=>$from, 'to'=>$to, 'body'=>$body,
        'subject'=>$mode === 'full' ? 'Ihre Vertragsunterlagen von Sichtwerk' : 'Ihr unterschriebenes Angebot von Sichtwerk',
        'message_id'=>'<sichtwerk.kopie.'.bin2hex(random_bytes(16)).'@'.substr(strrchr($from, '@'), 1).'>'];
    $attempts[] = $now;
    $status['copy_mail_attempts'] = $attempts;
    saveOrderStatus($r['id'], $status);
    if (!submitCustomerCopy($message, $settings, $files))
        abortPortal('Der Maildienst hat die Nachricht nicht angenommen. Bitte nutzen Sie den PDF-Download.', 503);
    $r['offer_email_sent_at'] = gmdate(DATE_ATOM);
    if ($mode === 'full') {
        $r['customer_copy']['state'] = 'submitted';
        $r['customer_copy']['submitted_at'] = gmdate(DATE_ATOM);
        $r['customer_copy']['customer_requested_email'] = $to;
    }
    saveJson(recordPath($r['id']).'/record.json', $r);
    if ($mode === 'full') purgeTemporaryDocuments($r);
    return ['ok'=>true, 'offer_copy'=>orderDocumentMode($r)];
}


// Called under the archive's record lock after the original PDF was verified.
// The requested recipient is temporary. Consume once before contacting the mailer.
function sendOfferCopyRequestedAtSigning(array $record): array {
    $email = $record['offer_email_request'] ?? null;
    if ($email === null || !orderStatusCurrent($record)) return $record;
    unset($record['offer_email_request']);
    $record['signing_email_result'] = 'unconfirmed';
    saveJson(recordPath($record['id']).'/record.json', $record);
    try {
        $status = initializeOrderStatus($record);
        if (!$status || !empty($status['closed_at'])) return $record;
        emailOrderDocument($record, $status, [
            'email'=>$email, 'confirmation'=>$email, 'mode'=>orderDocumentMode($record),
        ]);
        $record = recordById($record['id']);
        $record['signing_email_result'] = 'submitted';
        saveJson(recordPath($record['id']).'/record.json', $record);
    } catch (Throwable) {
        // Archival and the independent download succeed even on mail failure.
        $record = recordById($record['id']);
        error_log('Sichtwerk: Versand der angeforderten Angebotskopie nicht bestätigt.');
    }
    return $record;
}
