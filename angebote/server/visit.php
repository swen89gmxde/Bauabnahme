<?php
declare(strict_types=1);

// Separate, immutable pre-offer service agreement. No modification of offer or order-status records.
function visitPath(string $id): string {
 global $dataDir;
 if(!preg_match('/^[a-f0-9]{64}$/D',$id))abortPortal('Terminlink ist ungültig.',404);
 return $dataDir.'/visits/'.$id;
}
function visitRecord(string $id): array {
 $r=readJson(visitPath($id).'/record.json');
 if(($r['id']??null)!==$id)abortPortal('Dieser Terminlink ist nicht verfügbar.',404);
 return $r;
}
function visitDate(string $date,string $time): DateTimeImmutable {
 $d=DateTimeImmutable::createFromFormat('!Y-m-d H:i',$date.' '.$time,new DateTimeZone('Europe/Berlin'));
 if(!$d||$d->format('Y-m-d H:i')!==$date.' '.$time)abortPortal('Bitte gültiges Datum und Uhrzeit angeben.');
 return $d;
}
function visitActive(array $r): bool {global $dataDir;return $r['state']==='open'&&(readJson($dataDir.'/visit-scopes/'.$r['scope'].'.json')['id']??null)===$r['id']&&visitDate($r['date'],$r['time'])->getTimestamp()>time();}
function visitEarly(array $r): bool {
 // Count the full 14 calendar days and extend the cutoff at weekends/holidays.
 $end=(new DateTimeImmutable('today',new DateTimeZone('Europe/Berlin')))->modify('+14 days');
 while(offerNonWorkingDay($end))$end=$end->modify('+1 day');
 return visitDate($r['date'],$r['time'])<$end->modify('+1 day');
}
function visitVerifiedFile(array $r,string $role): array {
 $f=$r['files'][$role]??null;
 if(!is_array($f)||!in_array($role,['agb','widerruf','receipt'],true))abortPortal('Diese Datei gehört nicht zu diesem Termin.',404);
 $p=visitPath($r['id']).'/'.$role.($role==='receipt'?'.txt':'.pdf');
 if(!is_file($p)||is_link($p)||filesize($p)!==$f['size']||!hash_equals($f['sha256'],hash_file('sha256',$p)))abortPortal('Die gespeicherten Unterlagen konnten nicht geprüft werden.',503);
 return $f+['path'=>$p];
}
function visitCreate(array $input): array {
 global $dataDir,$config;
 if(($config['releases_enabled']??true)!==true)abortPortal('Kundenfreigaben sind noch gesperrt.',503);
 $name=checkoutText($input['customer_name']??null,160,'Kundenname');
 $customer=checkoutText($input['customer_id']??null,100,'Kundenkennung');
 $commission=checkoutText($input['commission']??null,100,'Kommission');
 $address=checkoutText($input['address']??null,400,'Objektanschrift');
 $kind=$input['customer_kind']??null;if(!in_array($kind,['consumer','business'],true))abortPortal('Bitte Kundenart auswählen.');
 $date=$input['date']??'';$time=$input['time']??'';
 if(!is_string($date)||!is_string($time)||visitDate($date,$time)->getTimestamp()<=time())abortPortal('Bitte einen zukünftigen Termin wählen.');
 $travel=$input['travel_cents']??null;if(!is_int($travel)||$travel<0||$travel>1000000)abortPortal('Bitte die Fahrtkosten einschließlich Umsatzsteuer ausdrücklich eingeben (auch 0,00 € möglich).');
 $duration=$input['duration_minutes']??90;if(!is_int($duration)||$duration<15||$duration>480)abortPortal('Bitte eine Dauer zwischen 15 und 480 Minuten angeben.');
 $scope=hash('sha256',strtolower($customer."\0".$commission));
 $request=$input['request_id']??'';if(!is_string($request)||!preg_match('/^[a-f0-9]{32}$/D',$request))abortPortal('Bitte die Vorbereitung neu öffnen.');
 lockPortal('visit-scope:'.$scope);directory($dataDir.'/visits');directory($dataDir.'/visit-scopes');
 $indexPath=$dataDir.'/visit-scopes/'.$scope.'.json';$index=readJson($indexPath);
 if(isset($index['id'])){$old=visitRecord($index['id']);lockPortal('visit:'.$old['id']);$old=visitRecord($old['id']);
  if(($old['request_id']??null)===$request)return visitOwner($old);
  if($old['state']==='confirmed')abortPortal('Für diese Kundenkennung und Kommission besteht bereits eine verbindliche Terminvereinbarung. Bitte persönlich klären.',409);
 }
 syncBundledLegal();$legal=legalMasters();$terms=readJson(dirname(__DIR__).'/visit-current.json');
 if(!in_array($terms['version']??null,[1,2],true)||($terms['fee_cents']??null)!==3000)abortPortal('Die Terminvorlage ist nicht vollständig eingerichtet.',503);
 $withdrawal=$terms['withdrawal'];unset($terms['withdrawal']);
 $agb=$legal['documents']['agb']??[];$source=$dataDir.'/legal/'.($agb['stored']??'');
 if(empty($agb['sha256'])||!is_file($source)||is_link($source)||!hash_equals($agb['sha256'],hash_file('sha256',$source)))abortPortal('Die aktuellen AGB sind nicht verfügbar.',503);
 $sources=['agb'=>[$agb,$source]];
 if($kind==='consumer'){$wp=dirname(__DIR__).'/'.$withdrawal['file'];if(!is_file($wp)||!hash_equals($withdrawal['sha256'],hash_file('sha256',$wp)))abortPortal('Die Widerrufsunterlagen sind nicht verfügbar.',503);$sources['widerruf']=[$withdrawal,$wp];}
 $token=bin2hex(random_bytes(32));$id=tokenId($token);$path=visitPath($id);directory($path);$files=[];
 foreach($sources as $role=>[$f,$src]){
  $dst=$path.'/'.$role.'.pdf';
  if(!copy($src,$dst)||filesize($dst)!==$f['size']||!hash_equals($f['sha256'],hash_file('sha256',$dst)))abortPortal('Die Vertragsunterlagen konnten nicht gesichert werden.',503);
  $files[$role]=array_intersect_key($f,array_flip(['name','version','size','sha256','mime','role']));
 }
 $r=['schema'=>1,'id'=>$id,'token'=>$token,'request_id'=>$request,'scope'=>$scope,'customer_name'=>$name,'customer_id'=>$customer,'commission'=>$commission,'address'=>$address,'customer_kind'=>$kind,'date'=>$date,'time'=>$time,'duration_minutes'=>$duration,'travel_cents'=>$travel,'fee_cents'=>$terms['fee_cents'],'total_cents'=>$travel+$terms['fee_cents'],'terms'=>$terms,'state'=>'open','created_at'=>gmdate(DATE_ATOM),'files'=>$files];
 saveJson($path.'/record.json',$r);
 if(isset($old)&&$old['state']==='open'){$old['state']='revoked';$old['closed_at']=gmdate(DATE_ATOM);saveJson(visitPath($old['id']).'/record.json',$old);}
 saveJson($indexPath,['id'=>$id]);return visitOwner($r);
}
function visitPublic(array $r): array {
 if($r['state']==='revoked')abortPortal('Dieser Terminlink ist gesperrt. Bitte kontaktieren Sie Sichtwerk - Neubauer.',410);
 $out=array_intersect_key($r,array_flip(['id','customer_name','address','customer_kind','date','time','fee_cents','travel_cents','total_cents','terms','state','files','accepted_at']));
 $out['can_confirm']=visitActive($r);$out['early_required']=$r['customer_kind']==='consumer'&&visitEarly($r);
 $out['copy_state']=$r['copy']['state']??null;
 return $out;
}
function visitOwner(array $r): array {return array_intersect_key($r,array_flip(['id','token','customer_name','customer_id','commission','address','customer_kind','date','time','duration_minutes','fee_cents','travel_cents','total_cents','state','created_at','accepted_at','acceptance','copy','notification']))+['can_confirm'=>visitActive($r)];}
function visitList(): array {global $dataDir;$out=[];foreach(glob($dataDir.'/visits/*/record.json')?:[] as $path){$r=readJson($path);if(!empty($r['id']))$out[]=visitOwner($r);}usort($out,fn($a,$b)=>strcmp($a['date'].' '.$a['time'],$b['date'].' '.$b['time']));return ['visits'=>$out];}
function visitReceipt(array $r): string {
 $t=$r['terms'];$a=$r['acceptance'];$format=fn($c)=>euroCents($c);
 $s="SICHTWERK - NEUBAUER\nVertragsbestätigung: Vor-Ort-Termin\n\nSwen Neubauer, Winterberg 2, 96361 Steinbach am Wald\nTelefon: 0151 11546112; E-Mail: sichtwerk.neubauer@gmx.de\n\nAuftraggeber: {$r['customer_name']}\nObjektanschrift: {$r['address']}\nTermin: ".visitDate($r['date'],$r['time'])->format('d.m.Y, H:i')." Uhr (deutsche Ortszeit)\n\nLeistung: {$t['service']}\nAufmaß- und Technikpauschale (brutto): ".$format($r['fee_cents'])."\nFahrtkosten (brutto): ".$format($r['travel_cents'])."\nGesamtbetrag inkl. gesetzlicher Umsatzsteuer: ".$format($r['total_cents'])."\n\n{$t['credit']}\n{$t['payment']}\nGesetzliche Mängelrechte bleiben unberührt.\n\nVerbindlich bestätigt durch: {$a['name']}\nZeitpunkt: ".(new DateTimeImmutable($r['accepted_at']))->setTimezone(new DateTimeZone('Europe/Berlin'))->format('d.m.Y, H:i:s T')."\nSchaltfläche: {$t['button']}\nBestätigung: {$t['consent']}\n";
 if($r['customer_kind']==='consumer')$s.="{$t['withdrawal_notice']}\n".($a['early']?"{$t['early']}\n{$t['early_ack']}\n":"Kein vorzeitiger Beginn ausdrücklich verlangt.\n")."Widerruf: ".withdrawalURL()." (andere gesetzlich zulässige Wege bleiben bestehen).\n";
 $s.="Vertragskopie: ".['email'=>'per E-Mail','whatsapp'=>'per WhatsApp (manuell durch Sichtwerk)','paper'=>'auf Papier (manuell durch Sichtwerk)'][$a['delivery']]."\n";
 if($a['delivery']!=='paper')$s.="Ich stimme zu, die vollständige Vertragskopie als speicherbare Dateien über den ausgewählten digitalen Weg zu erhalten.\n";
 $s.="\nVertragsunterlagen (beigefügt):\n";foreach($r['files'] as $role=>$f)if($role!=='receipt')$s.="{$f['name']} | Stand {$f['version']} | SHA-256 {$f['sha256']}\n";
 return $s;
}
function visitSend(array $r): array {
 $state=$r['copy']['state'];
 if($state!=='pending')return $r;
 $files=[];foreach(array_keys($r['files']) as $role)$files[]=visitVerifiedFile($r,$role);
 $r['copy']['state']='sending';saveJson(visitPath($r['id']).'/record.json',$r);
 try{
  $ok=submitCustomerCopy(['to'=>$r['acceptance']['email'],'from'=>CUSTOMER_COPY_SENDER,'subject'=>'Ihre Terminbestätigung - Sichtwerk Neubauer','body'=>"Vielen Dank für Ihre Terminbestätigung. Im Anhang erhalten Sie Ihre Vertragsbestätigung und die zugehörigen Unterlagen. Bitte speichern Sie diese für Ihre Unterlagen.",'message_id'=>'<sichtwerk.visit.'.$r['id'].'@sichtwerk-neubauer.de>'],completionNotificationSettings(),$files);
  $r['copy']['state']=$ok?'submitted':'pending';
  if($ok)$r['copy']['submitted_at']=gmdate(DATE_ATOM);
 }catch(Throwable){$r['copy']['state']='uncertain';}
 saveJson(visitPath($r['id']).'/record.json',$r);return $r;
}
function visitConfirm(array $r,array $input): array {
 if($r['state']==='confirmed')return visitPublic($r);
 if(!visitActive($r))abortPortal('Dieser Terminvorschlag kann nicht mehr angenommen werden. Bitte vereinbaren Sie einen neuen Termin.',409);
 $t=$r['terms'];
 if(($input['version']??null)!==$t['version']||($input['consent']??null)!==true||($r['customer_kind']==='consumer'&&($input['withdrawal']??null)!==true))abortPortal('Bitte die Vertragsbedingungen und Pflichtfelder bestätigen.');
 $early=($input['early']??null)===true&&($input['early_ack']??null)===true;
 if($r['customer_kind']==='consumer'&&visitEarly($r)&&!$early)abortPortal('Der Termin liegt nah. Bitte den vorzeitigen Beginn ausdrücklich verlangen und die Kenntnis bestätigen oder einen späteren Termin vereinbaren.');
 $name=checkoutText($input['name']??null,160,'vollständigen Namen');
 $delivery=$input['delivery']??null;if(!in_array($delivery,['email','whatsapp','paper'],true)||($delivery!=='paper'&&($input['copy_consent']??null)!==true))abortPortal('Bitte den Weg für Ihre Vertragskopie auswählen und gegebenenfalls bestätigen.');
 $email=$delivery==='email'?checkoutEmail($input['email']??null):'';
 if($email!==''&&$email!==($input['email_confirm']??null))abortPortal('Bitte beide E-Mail-Adressen abgleichen.');
 foreach(array_keys($r['files']) as $role)visitVerifiedFile($r,$role);
 $r['accepted_at']=gmdate(DATE_ATOM);$r['acceptance']=['name'=>$name,'consent'=>true,'withdrawal'=>$r['customer_kind']==='consumer','early'=>$r['customer_kind']==='consumer'&&$early,'delivery'=>$delivery,'email'=>$email];$r['state']='confirmed';
 $p=visitPath($r['id']).'/receipt.txt';$contents=visitReceipt($r);if(file_put_contents($p,$contents,LOCK_EX)!==strlen($contents))abortPortal('Die Vertragsbestätigung konnte nicht gespeichert werden.',503);
 $r['files']['receipt']=['name'=>'Terminbestaetigung.txt','mime'=>'text/plain; charset=UTF-8','size'=>filesize($p),'sha256'=>hash_file('sha256',$p),'version'=>'1','role'=>'receipt'];
 $r['copy']=['state'=>$delivery==='email'?'pending':'manual_required','requested_at'=>gmdate(DATE_ATOM)];
 $r['notification']=['state'=>'pending','requested_at'=>gmdate(DATE_ATOM)];
 saveJson(visitPath($r['id']).'/record.json',$r);
 if($delivery==='email'){try{$r=visitSend($r);}catch(Throwable){$r=visitRecord($r['id']);}}
 $r=visitNotify($r);
 return visitPublic($r);
}
function visitDownload(array $r,string $role): never {
 if($role==='package'){
  if($r['state']!=='confirmed')abortPortal('Noch keine Vertragsbestätigung verfügbar.',409);
  if(!class_exists('ZipArchive'))abortPortal('ZIP-Export ist auf diesem Webspace nicht verfügbar. Bitte die Dateien einzeln laden.',503);
  $tmp=visitPath($r['id']).'/export-'.bin2hex(random_bytes(8)).'.zip';register_shutdown_function(fn()=>@unlink($tmp));
  $z=new ZipArchive();if($z->open($tmp,ZipArchive::CREATE|ZipArchive::EXCL)!==true)abortPortal('Export nicht verfügbar.',503);
  foreach(array_keys($r['files']) as $key){$f=visitVerifiedFile($r,$key);if(!$z->addFile($f['path'],$f['name']))abortPortal('Export nicht verfügbar.',503);}
  if(!$z->close())abortPortal('Export nicht verfügbar.',503);
  downloadFile($tmp,'Vertragsbestaetigung_Vor-Ort-Termin.zip','application/zip');
 }
 $f=visitVerifiedFile($r,$role);downloadFile($f['path'],$f['name'],$f['mime']);
}
function visitOwnerAction(string $action,array $input): array {
 $id=(string)($input['id']??'');lockPortal('visit:'.$id);$r=visitRecord($id);
 if($action==='visit-revoke'){
  if($r['state']!=='open')abortPortal('Nur unbestätigte Termine können gesperrt werden.',409);
  $r['state']='revoked';$r['closed_at']=gmdate(DATE_ATOM);
 }elseif($action==='visit-copy-delivered'){
  if($r['state']!=='confirmed'||($input['delivered']??null)!==true)abortPortal('Bitte die tatsächliche vollständige Übergabe bestätigen.');
  foreach(array_keys($r['files']) as $role)visitVerifiedFile($r,$role);
  $r['copy']['state']='manual_delivered';$r['copy']['manual_delivered_at']=gmdate(DATE_ATOM);
 }elseif($action==='visit-notify-retry'){
  if($r['state']!=='confirmed')abortPortal('Nur bestätigte Termine können benachrichtigt werden.',409);
  if(($r['notification']['state']??'')==='submitted')return visitOwner($r);
  if(in_array($r['notification']['state']??'',['sending','uncertain'],true)&&($input['acknowledge']??null)!==true)abortPortal('Bitte vor erneutem Versand das Postfach prüfen.',409);
  $r['notification']=['state'=>'pending','requested_at'=>$r['notification']['requested_at']??gmdate(DATE_ATOM)];$r=visitNotify($r);
 }elseif($action==='visit-copy-retry'){
  if($r['state']!=='confirmed'||$r['acceptance']['delivery']!=='email'||!in_array($r['copy']['state'],['pending','sending','uncertain'],true))abortPortal('Kein ausstehender E-Mail-Versand.',409);
  if(in_array($r['copy']['state'],['sending','uncertain'],true)&&($input['acknowledge']??null)!==true)abortPortal('Bitte möglichen Doppelversand vorher prüfen.',409);
  $r['copy']['state']='pending';$r=visitSend($r);
 }
 saveJson(visitPath($id).'/record.json',$r);return visitOwner($r);
}

// Owner notification uses the already configured STRATO mail sender and the
// protected, verified acceptance. Sent status records mail handoff, not delivery.
function visitNotify(array $r): array {
 if($r['state']!=='confirmed'||($r['notification']['state']??null)!=='pending')return $r;
 $path=visitPath($r['id']).'/record.json';
 try{
  $settings=completionNotificationSettings();
  if($settings['enabled']!==true)throw new RuntimeException('disabled');
  $files=[visitVerifiedFile($r,'receipt')];
  // Freeze the proof and attach the same terms the customer accepted.
  foreach(['agb','widerruf'] as $role)if(isset($r['files'][$role]))$files[]=visitVerifiedFile($r,$role);
  $r['notification']['state']='sending';$r['notification']['attempts']=($r['notification']['attempts']??0)+1;saveJson($path,$r);
  $body="Ein Vor-Ort-Termin wurde verbindlich bestätigt.\n\nKunde: ".$r['customer_name']."\nKommission: ".$r['commission']."\nTermin: ".visitDate($r['date'],$r['time'])->format('d.m.Y H:i')." Uhr\nBestätigt von: ".$r['acceptance']['name']."\nGesamtbetrag brutto: ".euroCents($r['total_cents'])."\n\nDie unveränderliche Vertragsbestätigung und die zugehörigen Unterlagen befinden sich im Anhang und geschützt im Auftragsportal.\nVerwaltung: ".rtrim($GLOBALS['config']['origin'],'/')."/angebote/?vorbereiten=1\n";
  if(!in_array($r['copy']['state'],['submitted','manual_delivered'],true))$body.="\nBitte die vollständige Vertragskopie vor Durchführung des Termins an den Kunden übermitteln (falls noch ausstehend).";
  $ok=submitCustomerCopy(['to'=>$settings['to'],'from'=>$settings['from'],'subject'=>'Vor-Ort-Termin verbindlich bestätigt','body'=>$body,'message_id'=>'<sichtwerk.visit.owner.'.$r['id'].'@sichtwerk-neubauer.de>'],$settings,$files);
  $r['notification']['state']=$ok?'submitted':'pending';
  if($ok)$r['notification']['submitted_at']=gmdate(DATE_ATOM);
 }catch(Throwable){
  $r['notification']['state']=($r['notification']['state']??'')==='sending'?'uncertain':'pending';
 }
 saveJson($path,$r);return $r;
}

// A private read-only calendar subscription. Only the owner can retrieve or
// rotate the bearer secret; the feed includes name and timing, never addresses,
// fees, customer identifiers, documents, personal offer links or contract data.
function visitCalendarSettings(bool $rotate=false): array {
 global $dataDir,$config;
 lockPortal('visit-calendar');
 $p=$dataDir.'/visit-calendar.json';$r=readJson($p);
 if($rotate||!preg_match('/^[a-f0-9]{64}$/D',(string)($r['key']??''))){
  $r=['key'=>bin2hex(random_bytes(32)),'created_at'=>gmdate(DATE_ATOM)];saveJson($p,$r);
 }
 return ['url'=>rtrim($config['origin'],'/').'/angebote/server/api.php?action=visit-calendar-feed&key='.$r['key']];
}
function visitIcsEscape(string $s): string {return str_replace(["\\","\r\n","\r","\n",",",";"],["\\\\","\\n","\\n","\\n","\\,","\\;"],$s);}
function visitIcsFold(string $line): string {
 $out='';$segment='';$chars=preg_split('//u',$line,-1,PREG_SPLIT_NO_EMPTY);
 if($chars===false)return $line;
 foreach($chars as $c){if(strlen($segment)+strlen($c)>73){$out.=$segment."\r\n";$segment=' ';}$segment.=$c;}
 return $out.$segment;
}
function visitCalendarText(): string {
 global $dataDir;
 $lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Sichtwerk Neubauer//Vor-Ort-Termine//DE','CALSCALE:GREGORIAN','METHOD:PUBLISH','X-WR-CALNAME:Sichtwerk - Vor-Ort-Termine','X-WR-TIMEZONE:Europe/Berlin','REFRESH-INTERVAL;VALUE=DURATION:PT15M','X-PUBLISHED-TTL:PT15M'];
 foreach(glob($dataDir.'/visits/*/record.json')?:[] as $path){
  $r=readJson($path);if(empty($r['id'])||!in_array($r['state']??'',['open','confirmed'],true))continue;
  $confirmed=$r['state']==='confirmed';if(!$confirmed&&!visitActive($r))continue;
  $date=visitDate($r['date'],$r['time']);$duration=(int)($r['duration_minutes']??60);if($duration<15||$duration>480)$duration=60;
  $utc=new DateTimeZone('UTC');$stamp=(new DateTimeImmutable($confirmed?$r['accepted_at']:$r['created_at']))->setTimezone($utc)->format('Ymd\\THis\\Z');
  array_push($lines,'BEGIN:VEVENT','UID:visit-'.$r['id'].'@sichtwerk-neubauer.de','DTSTAMP:'.$stamp,'LAST-MODIFIED:'.$stamp,'SEQUENCE:'.($confirmed?'1':'0'),'DTSTART:'.$date->setTimezone($utc)->format('Ymd\\THis\\Z'),'DTEND:'.$date->modify('+'.$duration.' minutes')->setTimezone($utc)->format('Ymd\\THis\\Z'),'STATUS:'.($confirmed?'CONFIRMED':'TENTATIVE'),'TRANSP:OPAQUE','CLASS:PRIVATE','SUMMARY:'.visitIcsEscape(($confirmed?'Vor-Ort-Termin: ':'Vorbehalt: ').$r['customer_name']),'END:VEVENT');
 }
 $lines[]='END:VCALENDAR';return implode("\r\n",array_map('visitIcsFold',$lines))."\r\n";
}
function visitCalendarFeed(string $key): never {
 global $dataDir;
 $settings=readJson($dataDir.'/visit-calendar.json');$expected=$settings['key']??'';
 if(!preg_match('/^[a-f0-9]{64}$/D',$key)||!is_string($expected)||!hash_equals($expected,$key))abortPortal('Dieser Kalenderlink ist nicht verfügbar.',404);
 header('Content-Type: text/calendar; charset=UTF-8');header('Content-Disposition: inline; filename="Sichtwerk-Vor-Ort-Termine.ics"');header('X-Robots-Tag: noindex, nofollow, noarchive');echo visitCalendarText();exit;
}

// Preserve the original acceptance, including historic receipts. A separate
// customer copy produced from the frozen agreement excludes the internal
// commission field even for old acceptances. The source receipt is verified.
function visitCustomerReceipt(array $r): array {
 visitVerifiedFile($r,'receipt');
 $contents=visitReceipt($r);$hash=hash('sha256',$contents);
 $p=visitPath($r['id']).'/customer-receipt-'.$hash.'.txt';
 if(!is_file($p)){
  $tmp=$p.'.'.bin2hex(random_bytes(8)).'.tmp';
  if(file_put_contents($tmp,$contents,LOCK_EX)!==strlen($contents)||!rename($tmp,$p))abortPortal('Die Kundenkopie konnte nicht gespeichert werden.',503);
 }
 if(!is_file($p)||is_link($p)||!hash_equals($hash,hash_file('sha256',$p)))abortPortal('Die Kundenkopie konnte nicht geprüft werden.',503);
 return ['path'=>$p,'name'=>'Bestaetigung_Aufmass_und_Technik.txt','mime'=>'text/plain; charset=UTF-8','sha256'=>$hash,'size'=>strlen($contents)];
}
function visitMatchText(string $s): string {return strtolower(trim(preg_replace('/\s+/u',' ',$s)??$s));}
function visitRefForOffer(array $meta,string $customer,string $name,string $commission): ?array {
 global $dataDir;
 $chosen=$meta['visit_id']??null;
 if($chosen===null&&isset($meta['edit_source']['id'])){$old=recordById((string)$meta['edit_source']['id']);$chosen=$old['visit_ref']['id']??null;}
 if($chosen===null){
  $scope=hash('sha256',strtolower($customer."\0".$commission));$chosen=readJson($dataDir.'/visit-scopes/'.$scope.'.json')['id']??null;
  if(!$chosen)return null;
  if((visitRecord($chosen)['state']??'')!=='confirmed')return null;
 }elseif(!is_string($chosen)||!preg_match('/^[a-f0-9]{64}$/D',$chosen))abortPortal('Die gewählte Terminbestätigung ist ungültig.');
 $v=visitRecord($chosen);
 if($v['state']!=='confirmed'||visitMatchText($v['customer_id'])!==visitMatchText($customer)||visitMatchText($v['customer_name'])!==visitMatchText($name))abortPortal('Die Terminbestätigung gehört nicht eindeutig zu diesem Kunden. Bitte die Kundenzuordnung prüfen.',409);
 $f=visitCustomerReceipt($v);
 return ['id'=>$v['id'],'accepted_at'=>$v['accepted_at'],'sha256'=>$f['sha256'],'size'=>$f['size'],'name'=>$f['name'],'mime'=>$f['mime']];
}
function visitRefPublic(array $record): ?array {
 $ref=$record['visit_ref']??null;if(!$ref)return null;
 return array_intersect_key($ref,array_flip(['accepted_at','sha256','size','name','mime']));
}
function visitRefDownload(array $record): never {
 $ref=$record['visit_ref']??null;if(!$ref)abortPortal('Keine Vor-Ort-Terminbestätigung für dieses Angebot verfügbar.',404);
 $r=visitRecord($ref['id']);if($r['state']!=='confirmed'||visitMatchText($r['customer_id'])!==visitMatchText($record['customer_id'])||visitMatchText($r['customer_name'])!==visitMatchText($record['customer_name']))abortPortal('Keine passende Terminbestätigung verfügbar.',404);
 visitVerifiedFile($r,'receipt');$sha=$ref['sha256']??'';if(!is_string($sha)||!preg_match('/^[a-f0-9]{64}$/D',$sha))abortPortal('Die Terminbestätigung konnte nicht geprüft werden.',503);
 $file=visitPath($r['id']).'/customer-receipt-'.$sha.'.txt';if(!is_file($file)||is_link($file)||filesize($file)!==$ref['size']||!hash_equals($sha,hash_file('sha256',$file)))abortPortal('Die Terminbestätigung konnte nicht geprüft werden.',503);
 downloadFile($file,$ref['name'],$ref['mime']);
}
