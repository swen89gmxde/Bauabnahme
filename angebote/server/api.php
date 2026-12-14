<?php
declare(strict_types=1);
require __DIR__.'/store.php';
header('Cache-Control: no-store, private, max-age=0');header('Referrer-Policy: no-referrer');header('X-Content-Type-Options: nosniff');header('X-Frame-Options: DENY');header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
function reply(array $data,int $status=200): never {http_response_code($status);header('Content-Type: application/json; charset=utf-8');echo json_encode($data,JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR);exit;}
function jsonInput(): array {$raw=file_get_contents('php://input',false,null,0,32769);if($raw===false||strlen($raw)>32768)abortPortal('Die Anfrage ist zu groß.');$data=json_decode($raw,true);if(!is_array($data))abortPortal('Die Anfrage ist ungültig.');return $data;}
function metadataInput(): array {$raw=(string)($_POST['metadata']??'');if(strlen($raw)>2097152)abortPortal('Die Angebotsangaben sind zu lang.');$data=json_decode($raw,true);if(!is_array($data))abortPortal('Die Angebotsangaben sind ungültig.');return $data;}
function downloadFile(string $path,string $name,string $mime,bool $inline=false): never {if(!is_file($path))abortPortal('Diese Datei ist nicht verfügbar.',404);header('Content-Type: '.$mime);$fallback=preg_replace('/[^a-zA-Z0-9_.-]/','_',$name);header('Content-Disposition: '.($inline?'inline':'attachment').'; filename="'.$fallback.'"; filename*=UTF-8\'\''.rawurlencode($name));header('Content-Length: '.filesize($path));readfile($path);exit;}
try {
 if(PHP_VERSION_ID<80100)abortPortal('Die Angebotsablage benötigt PHP 8.1 oder neuer.',503);
 $web=realpath($_SERVER['DOCUMENT_ROOT']??'')?:'';$configPath=getenv('SICHTWERK_SIGN_CONFIG')?:dirname($web).'/sichtwerk-signieren-private/config.php';$cr=realpath($configPath);$outside=fn($p)=>$p!==$web&&!str_starts_with($p.'/',rtrim($web,'/').'/');if(!$web||!$cr||!$outside($cr))abortPortal('Die geschützte Angebotsablage ist noch nicht eingerichtet.',503,'not_configured');$config=require $cr;if(!is_array($config)||empty($config['origin'])||empty($config['password_hash'])||empty($config['data_dir']))abortPortal('Die Angebotsablage ist noch nicht vollständig eingerichtet.',503);
 $origin=rtrim($config['origin'],'/');$localTest=getenv('SICHTWERK_TEST_HTTP')==='1'&&in_array($_SERVER['REMOTE_ADDR']??'',['127.0.0.1','::1'],true);if(!$localTest&&(empty($_SERVER['HTTPS'])||$_SERVER['HTTPS']==='off'||!str_starts_with($origin,'https://')))abortPortal('Bitte den sicheren HTTPS-Link verwenden.');umask(0077);directory($config['data_dir']);$dataDir=realpath($config['data_dir']);if(!$dataDir||!$outside($dataDir))abortPortal('Die Ablage muss außerhalb des öffentlichen Webverzeichnisses liegen.',503);
 $method=$_SERVER['REQUEST_METHOD']??'GET';$action=$_GET['action']??'';$allowed=['visit-view'=>'GET','visit-document'=>'GET','visit-confirm'=>'POST','visit-decline'=>'POST','visit-list'=>'GET','visit-create'=>'POST','visit-revoke'=>'POST','visit-owner-download'=>'GET','visit-copy-delivered'=>'POST','visit-copy-retry'=>'POST','visit-notify-retry'=>'POST','visit-calendar-settings'=>'POST','visit-calendar-feed'=>'GET','visit-offer-receipt'=>'GET','create-result'=>'GET','owner-customer-link'=>'POST','record-edit'=>'GET','record-edit-file'=>'GET','order-status-email'=>'POST','order-status-view'=>'GET','order-status-download'=>'GET','order-status-owner'=>'POST','order-status-save'=>'POST','order-status-planning'=>'POST','order-status-invoice'=>'POST','order-status-invoice-due'=>'POST','order-status-payment-add'=>'POST','order-status-payment-remove'=>'POST','order-status-close'=>'POST','insurance-access'=>'GET','insurance-document'=>'GET','insurance-complete'=>'POST','insurance-link'=>'POST','insurance-customer-link'=>'POST','insurance-notification-retry'=>'POST','record-trash'=>'POST','record-restore'=>'POST','record-purge'=>'POST','record-retention'=>'POST','record-cleanup'=>'POST','status'=>'GET','login'=>'POST','logout'=>'POST','legal'=>'GET','legal-upload'=>'POST','create'=>'POST','archive-test'=>'POST','list'=>'GET','revoke'=>'POST','access'=>'GET','unlock'=>'POST','offer'=>'GET','document'=>'GET','attachment'=>'GET','complete'=>'POST','archive-progress'=>'POST','archive-retry'=>'POST','notification-retry'=>'POST','owner-file'=>'GET','customer-copy-retry'=>'POST','customer-copy-manual'=>'POST','withdrawals'=>'GET','withdrawal-retry'=>'POST'];if(($allowed[$action]??'')!==$method)abortPortal('Diese Aktion ist nicht verfügbar.',405);if($method==='POST'&&($_SERVER['HTTP_ORIGIN']??'')!==$origin)abortPortal('Diese Anfrage wurde nicht über die Angebotsseite gestellt.',403);
 if(str_starts_with($action,'visit-'))require_once __DIR__.'/visit.php';
 if($action==='visit-calendar-feed')visitCalendarFeed((string)($_GET['key']??''));
 if(in_array($action,['order-status-view','order-status-download','order-status-email'],true)){
  [$record,$status,$audience]=orderStatusAccess((string)($_SERVER['HTTP_X_ORDER_STATUS_TOKEN']??''),$action==='order-status-email');
  if($action==='order-status-view')reply(publicOrderStatus($record,$status,$audience));
  if($action==='order-status-email'){
   if($audience!=='customer')orderStatusInvalid();
   reply(emailOrderDocument($record,$status,jsonInput()));
  }
  $fileId=$_GET['file']??'';
  orderStatusDownload($record,$status,$audience,is_string($fileId)?$fileId:'');
 }
 directory($dataDir.'/sessions');session_save_path($dataDir.'/sessions');session_name('sichtwerk_signieren');session_set_cookie_params(['lifetime'=>0,'path'=>rtrim(dirname($_SERVER['SCRIPT_NAME'],2),'/').'/','secure'=>!$localTest,'httponly'=>true,'samesite'=>'Strict']);ini_set('session.use_strict_mode','1');session_start();if(empty($_SESSION['csrf']))$_SESSION['csrf']=bin2hex(random_bytes(32));$admin=portalOwnerAuthenticated();
 if($action==='status')reply(['configured'=>true,'authenticated'=>$admin,'csrf'=>$_SESSION['csrf'],'archive_provider'=>$admin?newArchiveProvider():null,'archive_ready'=>$admin?stratoArchiveReady():null,'drive_configured'=>$admin?driveConfigured():null,'releases_enabled'=>$admin?($config['releases_enabled']??true):null]);
 if($method==='POST'&&!hash_equals($_SESSION['csrf'],(string)($_SERVER['HTTP_X_CSRF_TOKEN']??'')))abortPortal('Bitte die Seite neu laden und erneut öffnen.',403,'csrf');
 $token=(string)($_SERVER['HTTP_X_OFFER_TOKEN']??'');
 if(in_array($action,['visit-view','visit-document','visit-confirm','visit-decline'],true)){
  $id=tokenId($token);lockPortal('visit:'.$id,$method==='POST'?LOCK_EX:LOCK_SH);$r=visitRecord($id);$visible=visitPublic($r);
  if($action==='visit-view')reply($visible+['csrf'=>$_SESSION['csrf']]);
  if($action==='visit-document')visitDownload($r,(string)($_GET['role']??''));
  if($action==='visit-confirm')reply(visitConfirm($r,jsonInput()));
  if(!visitActive($r))abortPortal('Dieser Terminvorschlag ist nicht mehr offen.',409);
  $r['state']='declined';$r['closed_at']=gmdate(DATE_ATOM);saveJson(visitPath($id).'/record.json',$r);reply(visitPublic($r));
 }
 if($action==='insurance-access')reply(insuranceAccess($token));
 if($action==='insurance-complete')reply(completeInsurance($token,metadataInput(),$_FILES['pdf']??[]));
 if($action==='insurance-document'){
  [$id,$record]=lockedInsuranceToken($token);requireOpenInsurance($record);$asset=(string)($_GET['id']??'');
  if($asset==='original')downloadFile(recordPath($id).'/original.pdf',$record['filename'],'application/pdf',true);
  foreach($record['insurance']['base_attachments'] as $f)if(hash_equals($f['id'],$asset)){ $path=recordPath($id).'/asset-'.$f['id'];if(!is_file($path)||is_link($path)||filesize($path)!==$f['size']||!hash_equals($f['sha256'],hash_file('sha256',$path)))abortPortal('Die Anlage konnte nicht geprüft werden.',503);downloadFile($path,$f['name'],$f['mime']);}abortPortal('Diese Datei gehört nicht zu dieser Versicherungsfreigabe.',404);
 }

 if($action==='visit-offer-receipt'){[$id,$r]=lockRecordByToken($token,LOCK_SH);activeRecord($r);requireCustomer($id,$r);visitRefDownload($r);}
 if(in_array($action,['access','unlock','offer','document','attachment'],true)){
  [$id,$record]=lockRecordByToken($token,$method==='POST'?LOCK_EX:LOCK_SH);activeRecord($record);
  if($action==='access'){if(!$record['require_code'])grantCustomer($id);reply(['requires_code'=>$record['require_code'],'unlocked'=>customerAuthorized($id,$record),'csrf'=>$_SESSION['csrf']]);}
  if($action==='unlock'){$input=jsonInput();$code=(string)($input['code']??'');if(!rateLimit('code:'.$id,fn()=>preg_match('/^\d{6}$/D',$code)&&password_verify($code,$record['code_hash']??'')))abortPortal('Der Kundencode stimmt nicht.',403,'wrong_code');grantCustomer($id);reply(['ok'=>true]);}
  requireCustomer($id,$record);if($action==='offer')reply(publicOffer($record,$id));
  if($action==='document')downloadFile(recordPath($id).'/original.pdf',$record['filename'],'application/pdf',true);
  $asset=(string)($_GET['id']??'');foreach($record['attachments'] as $file)if(hash_equals($file['id'],$asset))downloadFile(recordPath($id).'/asset-'.$file['id'],$file['name'],$file['mime']);abortPortal('Diese Datei gehört nicht zu diesem Angebot.',404);
 }
 if($action==='complete'){$result=completeOffer($token,metadataInput(),$_FILES['pdf']??[]);reply($result,$result['ok']?200:202);}
 if($action==='archive-progress'){$result=retryCustomerArchive($token,jsonInput());reply($result,$result['ok']?200:202);}
 if($action==='login'){$input=jsonInput();$password=(string)($input['password']??'');if(strlen($password)>512||!rateLimit('admin',fn()=>password_verify($password,$config['password_hash'])))abortPortal('Das Passwort stimmt nicht.',401);session_regenerate_id(true);$_SESSION['authenticated_at']=time();$_SESSION['password_fingerprint']=portalPasswordFingerprint();$_SESSION['csrf']=bin2hex(random_bytes(32));reply(['csrf'=>$_SESSION['csrf']]);}
 if(!$admin)abortPortal('Bitte zuerst als Sichtwerk anmelden.',401);
 if($action==='visit-list')reply(visitList());
 if($action==='visit-calendar-settings')reply(visitCalendarSettings((jsonInput()['rotate']??null)===true));
 if($action==='visit-create')reply(visitCreate(jsonInput()),201);
 if($action==='visit-owner-download'){$id=(string)($_GET['id']??'');lockPortal('visit:'.$id,LOCK_SH);visitDownload(visitRecord($id),(string)($_GET['role']??''));}
 if(in_array($action,['visit-revoke','visit-copy-delivered','visit-copy-retry','visit-notify-retry'],true))reply(visitOwnerAction($action,jsonInput()));
 if($action==='create-result')reply(savedCreateResult((string)($_GET['request']??'')));
 if($action==='owner-customer-link'){$input=jsonInput();reply(ownerRestoreCustomerLink((string)($input['id']??''),$input));}
 if(in_array($action,['record-edit','record-edit-file'],true)){
  $id=(string)($_GET['id']??'');$r=recordById($id);lockPortal('scope:'.$r['scope'],LOCK_SH);lockPortal('record:'.$id,LOCK_SH);$r=recordById($id);requireEditableOffer($r);
  if($action==='record-edit')reply(editableOffer($r));
  if(!hash_equals(offerEditFingerprint($r),(string)($_GET['fingerprint']??'')))abortPortal('Der Vorgang wurde inzwischen geändert. Bitte erneut zum Bearbeiten öffnen.',409,'edit_stale');
  $f=editableOfferFile($r,(string)($_GET['file']??''));downloadFile($f['path'],$f['name'],$f['mime']);
 }
 if(in_array($action,['order-status-owner','order-status-save','order-status-planning','order-status-invoice','order-status-invoice-due','order-status-payment-add','order-status-payment-remove','order-status-close'],true)){
  if($action==='order-status-invoice')reply(handleOwnerOrderStatus($action,$_POST,$_FILES['invoice']??[]),201);
  reply(handleOwnerOrderStatus($action,jsonInput()));
 }
 if(in_array($action,['record-trash','record-restore','record-purge','record-retention'],true)){$input=jsonInput();reply(recordLifecycle((string)($input['id']??''),substr($action,7),$input));}
 if($action==='record-cleanup')reply(runRecordCleanup());
 if(in_array($action,['insurance-link','insurance-customer-link'],true)){$input=jsonInput();reply(ownerWorkflowLink((string)($input['id']??''),$action==='insurance-link'?'insurance':'customer'));}
 if($action==='insurance-notification-retry'){$input=jsonInput();$r=recordById((string)($input['id']??''));lockPortal('scope:'.$r['scope']);lockPortal('record:'.$r['id']);$r=recordById($r['id']);if($r['state']!=='active'||($r['insurance']['state']??'')!=='accepted')abortPortal('Für diesen Vorgang ist keine neue Versichererzusage ausstehend.',409);reply(['ok'=>true,'insurance'=>insurancePublic(notifyInsuranceConfirmed($r,true,($input['acknowledge_possible_duplicate']??false)===true))]);}
 if($action==='notification-retry'){$input=jsonInput();reply(retryCompletionNotification((string)($input['id']??''),($input['acknowledge_possible_duplicate']??false)===true));}
 if($action==='customer-copy-manual'){$input=jsonInput();reply(manualCustomerCopy((string)($input['id']??''),$input));}
 if($action==='customer-copy-retry'){$input=jsonInput();reply(retryCustomerCopy((string)($input['id']??''),($input['acknowledge_possible_duplicate']??false)===true));}
 if($action==='withdrawals')reply(['withdrawals'=>listWithdrawals()]);
 if($action==='withdrawal-retry'){$input=jsonInput();reply(retryWithdrawalReceipts((string)($input['id']??''),($input['acknowledge_possible_duplicate']??false)===true));}
 if($action==='archive-retry'){$result=retryOwnerArchive((string)(jsonInput()['id']??''));reply($result,$result['ok']?200:202);}
 if($action==='logout'){$_SESSION=[];session_destroy();reply(['ok'=>true]);}
 if(in_array($action,['legal','legal-upload','create','archive-test','list'],true))syncBundledLegal();
 if($action==='legal'){$l=legalMasters();$notification=completionNotificationSettings();reply(['archive_mode'=>newArchiveMode(),'archive_provider'=>newArchiveProvider(),'archive_ready'=>stratoArchiveReady(),'notification_recipient'=>$notification['to'],'notification_enabled'=>$notification['enabled']===true,'drive_configured'=>driveConfigured(),'releases_enabled'=>$config['releases_enabled']??true,'generation'=>$l['generation']??0,'documents'=>publicFiles(array_values($l['documents']??[])),'missing'=>array_values(array_diff(['agb','widerruf'],array_keys($l['documents']??[])))]);}
 if($action==='legal-upload')reply(legalUpload($_FILES['pdf']??[],cleanText($_POST['role']??'',20),cleanText($_POST['version']??'',80)),201);
 if($action==='create')reply(createOffer(metadataInput(),$_FILES['pdf']??[],uploadedList('attachments')),201);
 if($action==='archive-test')reply(createArchiveTest($_FILES['pdf']??[],uploadedList('attachments'),($_POST['checkout_test']??'')==='1',($_POST['authority_test']??'')==='1'),201);
 if($action==='list'){$records=[];$generation=legalMasters()['generation']??0;foreach(glob($dataDir.'/records/*/record.json')?:[] as $path){$r=readJson($path);if(!$r)continue;$trash=($_GET['trash']??'')==='1';if(($r['state']==='trashed')!==$trash)continue;$visible=array_intersect_key($r,array_flip(['id','title','customer_id','customer_name','commission','revision','state','created','created_at','expires','legal_generation']));$visible['links']=ownerRecordLinks($r);$visible['visit_ref']=!empty($r['visit_ref']);$visible['insurance']=insurancePublic($r);$visible['trash']=$r['trash']??null;$visible['legal_update_available']=($r['legal_generation']??0)<$generation;$visible['completed_at']=$r['completion']['completed_at']??null;$visible['authority']=$r['completion']['authority']??null;$visible['customer_copy']=customerCopyStatus($r);$visible['notification']=completionNotificationStatus($r);$visible['archive_state']=$r['archive']['state']??null;$visible['archive_error']=$r['archive']['last_error']??null;$visible['archive_mode']=archiveMode($r);$visible['archive_provider']=archiveProvider($r);$visible['local_cleanup']=$r['local_cleanup']??null;$visible['drive_pdf_url']=archivedSignedURL($r);$visible['saved_locally']=signedSavedLocally($r);$visible['order_status_available']=orderStatusVisibleToOwner($r);$records[]=$visible+recordOverviewFields($r);}usort($records,fn($a,$b)=>($b['created']<=>$a['created'])?:strcmp($a['id'],$b['id']));$offset=max(0,(int)($_GET['offset']??0));reply(['records'=>array_slice($records,$offset,200),'next_offset'=>$offset+200<count($records)?$offset+200:null,'total'=>count($records)]);}
 if($action==='revoke'){$input=jsonInput();$id=isset($input['id'])?(string)$input['id']:tokenId((string)($input['token']??''));$r=recordById($id);lockPortal('scope:'.$r['scope']);lockPortal('record:'.$id);$r=recordById($id);if(in_array($r['state'],['active','insurance_pending','archive_pending'],true)){$r['state']='revoked';$r['closed_at']=gmdate(DATE_ATOM);saveJson(recordPath($id).'/record.json',$r);}reply(['ok'=>true]);}
 if($action==='owner-file'){$id=(string)($_GET['id']??'');$r=recordById($id);$kind=$_GET['kind']??'signed';if($kind==='visit-confirmation'){require_once __DIR__.'/visit.php';visitRefDownload($r);}if($kind==='insurance')downloadFile(verifyInsurancePDF($r),'Versichererzusage_'.$r['commission'].'.pdf','application/pdf');if($kind==='signed'&&!empty($r['completion']))downloadFile(ownerSignedPath($r),'Angebot_'.$r['commission'].'_unterschrieben.pdf','application/pdf');if($kind==='original')downloadFile(portalAssetPath($r,'original.pdf'),$r['filename'],'application/pdf');if($kind==='customer-copy'){
 lockPortal('record:'.$id);$r=recordById($id);
 if(empty($r['checkout'])||empty($r['customer_copy'])||in_array($r['customer_copy']['state'],['submitted','manual_delivered'],true))abortPortal('Für diesen Vorgang ist keine manuelle Vertragskopie ausstehend.',409);
 if(!class_exists('ZipArchive'))abortPortal('Der Versandexport benötigt die ZIP-Erweiterung.',503);$files=customerCopyFiles($r);$tmp=recordPath($id).'/customer-copy-'.bin2hex(random_bytes(8)).'.zip';$z=new ZipArchive();if($z->open($tmp,ZipArchive::CREATE)!==true)abortPortal('Die Vertragskopie konnte nicht erstellt werden.',503);foreach($files as $i=>$f)$z->addFile($f['path'],sprintf('%02d_', $i+1).$f['name']);$z->addFromString('Vertragsbestaetigung.txt',checkoutSummaryText($r)."\nIhre Angebotsannahme ist am ".$r['completion']['accepted_at']." bei Sichtwerk eingegangen.\n");$z->close();register_shutdown_function(static function()use($tmp){if(is_file($tmp))unlink($tmp);});downloadFile($tmp,'Vertragskopie_'.$r['commission'].'.zip','application/zip');
 }if($kind==='archive'){if(archiveMode($r)==='signed_pdf_only')abortPortal('Für diese Freigabe wird ausschließlich die unterschriebene PDF archiviert.',410,'drive_only');
 if(!class_exists('ZipArchive'))abortPortal('Der ZIP-Export benötigt die ZIP-Erweiterung auf dem Webspace.',503);lockPortal('archive:'.$id);$tmp=recordPath($id).'/export-'.bin2hex(random_bytes(8)).'.zip';$z=new ZipArchive();if($z->open($tmp,ZipArchive::CREATE)!==true)abortPortal('Das Unterlagenpaket konnte nicht erstellt werden.',503);if(!empty($r['insurance'])&&($r['archive']['state']??'')==='verified'){try{verifyInsuranceBundle($r);verifyStratoArchive($r);}catch(Throwable){abortPortal('Das Archivpaket konnte nicht geprüft werden.',503);}}$z->addFile(portalAssetPath($r,'original.pdf'),'01_Angebot.pdf');$n=2;foreach($r['attachments'] as $f){$name=sprintf('%02d_', $n++).$f['name'];$z->addFile(portalAssetPath($r,'asset-'.$f['id']),$name);$z->setCompressionName($name,ZipArchive::CM_STORE);}if(!empty($r['completion']))$z->addFile(ownerSignedPath($r),'Unterschriebenes_Angebot.pdf');$m=array_diff_key($r,array_flip(['code_hash']));unset($m['completion']['request_hash']);$z->addFromString('Unterlagenstand.json',json_encode($m,JSON_UNESCAPED_UNICODE|JSON_PRETTY_PRINT));$z->close();register_shutdown_function(static function()use($tmp){if(is_file($tmp))unlink($tmp);});downloadFile($tmp,'Unterlagen_'.$r['commission'].'.zip','application/zip');}
 if($kind==='manifest')reply(array_diff_key($r,array_flip(['code_hash'])));abortPortal('Die unterschriebene PDF ist noch nicht vorhanden.',404);}
} catch(PortalError $e){reply(['error'=>$e->getMessage(),'code'=>$e->reason],$e->status);} catch(Throwable $e){error_log('Sichtwerk portal: '.$e->getMessage());reply(['error'=>'Der Vorgang konnte momentan nicht gespeichert werden. Bitte erneut versuchen.','code'=>'server_error'],503);}
