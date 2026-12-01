import {useEffect,useState} from 'react';
import QRCode from 'qrcode';
import './TotpSetup.css';

function groupedKey(value){
 return String(value||'').match(/.{1,4}/g)?.join(' ')||'';
}

export function TotpSetup({otpauthUri,setupKey,account}){
 const [qr,setQr]=useState(null);
 const [copied,setCopied]=useState(false);
 useEffect(()=>{
  let current=true;
  if(otpauthUri)QRCode.toDataURL(otpauthUri,{width:200,margin:2,color:{dark:'#19382c',light:'#ffffff'}}).then(value=>{if(current)setQr({uri:otpauthUri,value});}).catch(()=>{if(current)setQr({uri:otpauthUri,value:null});});
  return()=>{current=false;};
 },[otpauthUri]);
 async function copyKey(){
  try{await navigator.clipboard.writeText(String(setupKey||''));setCopied(true);}catch{setCopied(false);}
 }
 const qrData=qr?.uri===otpauthUri?qr.value:'';
 return <div className="um-authenticator-setup">
  <div className="um-authenticator-qr">{qrData?<img src={qrData} width="200" height="200" alt="Authenticator app setup QR code"/>:<span>{qr?.uri===otpauthUri?'QR unavailable. Enter the key below.':'Preparing QR code…'}</span>}</div>
  {account&&<p className="um-authenticator-account">{account}</p>}
  <a className="um-authenticator-open" href={otpauthUri}>Open in authenticator app</a>
  <details className="um-authenticator-key">
   <summary>Can't scan? Enter this key instead</summary>
   <p>Enter this setup key in your authenticator app.</p>
   <div><code>{groupedKey(setupKey)}</code><button type="button" className="ws-button" onClick={copyKey}>{copied?'Copied':'Copy'}</button></div>
  </details>
 </div>;
}
