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
 $scope=hash('sha256',strtolower($customer."\0".$commission));
 $request=$input['request_id']??'';if(!is_string($request)||!preg_match('/^[a-f0-9]{32}$/D',$request))abortPortal('Bitte die Vorbereitung neu öffnen.');
 lockPortal('visit-scope:'.$scope);directory($dataDir.'/visits');directory($dataDir.'/visit-scopes');
 $indexPath=$dataDir.'/visit-scopes/'.$scope.'.json';$index=readJson($indexPath);
 if(isset($index['id'])){$old=visitRecord($index['id']);lockPortal('visit:'.$old['id']);$old=visitRecord($old['id']);
  if(($old['request_id']??null)===$request)return visitOwner($old);
  if($old['state']==='confirmed')abortPortal('Für diese Kundenkennung und Kommission besteht bereits eine verbindliche Terminvereinbarung. Bitte persönlich klären.',409);
 }
 syncBundledLegal();$legal=legalMasters();$terms=readJson(dirname(__DIR__).'/visit-current.json');
 if(($terms['version']??null)!==1||($terms['fee_cents']??null)!==3000)abortPortal('Die Terminvorlage ist nicht vollständig eingerichtet.',503);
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
 $r=['schema'=>1,'id'=>$id,'token'=>$token,'request_id'=>$request,'scope'=>$scope,'customer_name'=>$name,'customer_id'=>$customer,'commission'=>$commission,'address'=>$address,'customer_kind'=>$kind,'date'=>$date,'time'=>$time,'travel_cents'=>$travel,'fee_cents'=>$terms['fee_cents'],'total_cents'=>$travel+$terms['fee_cents'],'terms'=>$terms,'state'=>'open','created_at'=>gmdate(DATE_ATOM),'files'=>$files];
 saveJson($path.'/record.json',$r);
 if(isset($old)&&$old['state']==='open'){$old['state']='revoked';$old['closed_at']=gmdate(DATE_ATOM);saveJson(visitPath($old['id']).'/record.json',$old);}
 saveJson($indexPath,['id'=>$id]);return visitOwner($r);
}
function visitPublic(array $r): array {
 if($r['state']==='revoked')abortPortal('Dieser Terminlink ist gesperrt. Bitte kontaktieren Sie Sichtwerk - Neubauer.',410);
 $out=array_intersect_key($r,array_flip(['id','customer_name','commission','address','customer_kind','date','time','fee_cents','travel_cents','total_cents','terms','state','files','accepted_at']));
 $out['can_confirm']=visitActive($r);$out['early_required']=$r['customer_kind']==='consumer'&&visitEarly($r);
 $out['copy_state']=$r['copy']['state']??null;
 return $out;
}
function visitOwner(array $r): array {return array_intersect_key($r,array_flip(['id','token','customer_name','customer_id','commission','address','customer_kind','date','time','fee_cents','travel_cents','total_cents','state','created_at','accepted_at','acceptance','copy']))+['can_confirm'=>visitActive($r)];}
function visitList(): array {global $dataDir;$out=[];foreach(glob($dataDir.'/visits/*/record.json')?:[] as $path){$r=readJson($path);if(!empty($r['id']))$out[]=visitOwner($r);}usort($out,fn($a,$b)=>strcmp($a['date'].' '.$a['time'],$b['date'].' '.$b['time']));return ['visits'=>$out];}
function visitReceipt(array $r): string {
 $t=$r['terms'];$a=$r['acceptance'];$format=fn($c)=>euroCents($c);
 $s="SICHTWERK - NEUBAUER\nVertragsbestätigung: Vor-Ort-Termin\n\nSwen Neubauer, Winterberg 2, 96361 Steinbach am Wald\nTelefon: 0151 11546112; E-Mail: sichtwerk.neubauer@gmx.de\n\nAuftraggeber: {$r['customer_name']}\nKommission: {$r['commission']}\nObjektanschrift: {$r['address']}\nTermin: ".visitDate($r['date'],$r['time'])->format('d.m.Y, H:i')." Uhr (deutsche Ortszeit)\n\nLeistung: {$t['service']}\nAufmaß- und Technikpauschale (brutto): ".$format($r['fee_cents'])."\nFahrtkosten (brutto): ".$format($r['travel_cents'])."\nGesamtbetrag inkl. gesetzlicher Umsatzsteuer: ".$format($r['total_cents'])."\n\n{$t['credit']}\n{$t['payment']}\nGesetzliche Mängelrechte bleiben unberührt.\n\nVerbindlich bestätigt durch: {$a['name']}\nZeitpunkt: ".(new DateTimeImmutable($r['accepted_at']))->setTimezone(new DateTimeZone('Europe/Berlin'))->format('d.m.Y, H:i:s T')."\nSchaltfläche: {$t['button']}\nBestätigung: {$t['consent']}\n";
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
 saveJson(visitPath($r['id']).'/record.json',$r);
 if($delivery==='email')$r=visitSend($r);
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
 }elseif($action==='visit-copy-retry'){
  if($r['state']!=='confirmed'||$r['acceptance']['delivery']!=='email'||!in_array($r['copy']['state'],['pending','sending','uncertain'],true))abortPortal('Kein ausstehender E-Mail-Versand.',409);
  if(in_array($r['copy']['state'],['sending','uncertain'],true)&&($input['acknowledge']??null)!==true)abortPortal('Bitte möglichen Doppelversand vorher prüfen.',409);
  $r['copy']['state']='pending';$r=visitSend($r);
 }
 saveJson(visitPath($id).'/record.json',$r);return visitOwner($r);
}
