export interface ReviewShot{
  number:number;
  scene?:number;
  seconds?:number;
  dialogue:string;
  jpeg?:string;
  missing?:string;
}
const escapeHTML=(text:string)=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const privateMarker=/[a-z][a-z0-9+.-]{0,20}:\/\/|(?:file|blob|data|mailto):|\/\/|\/(?:api|Users|private|home|var|tmp)\/|[a-z]:[\\/]|www\.|@|\b(?:[a-z0-9-]+\.)+[a-z]{2,63}\b|\b(?:\d{1,3}\.){3}\d{1,3}\b|\b(?:sk-|ghp_|ms-|github_pat_)[\w-]{8,}|(?:token|secret|signature|password|api[_-]?key)\s*[:=]|bearer\s+\S+/i;

export function printableDialogue(text:string){
  let probe=text;
  for(let i=0;i<=2;i++){
    // Inspect and decode the same text, including full-width escapes and invisible separators.
    // Keep the unmodified dialogue for print when all checks pass.
    probe=probe.normalize('NFKC').replace(/[\u0000-\u001f\u200b-\u200f\u2060\ufeff]/g,'');
    if(privateMarker.test(probe))return '（含链接或私密标记，此句已隐藏）';
    if(!/%[a-f0-9]{2}/i.test(probe))break;
    if(i===2)return '（编码待核对，此句已隐藏）';
    try{probe=decodeURIComponent(probe.replace(/%(?![0-9a-f]{2})/gi,'%25'));}catch{return '（编码待核对，此句已隐藏）';}
  }
  return text.replace(/\r\n?/g,'\n');
}

const graphemes = new Intl.Segmenter('und', {granularity:'grapheme'});

// Wrap before printing so a very long utterance can continue on a page with its own header.
export function dialogueBlocks(text:string){
  const lines:string[]=[];
  for(const raw of printableDialogue(text).split('\n')){
    let line='',units=0;
    for(const {segment:c} of graphemes.segment(raw)){
      const add=c==='\t'?8:/^[\x20-\x7e]$/.test(c)?1:2;
      if(units+add>44){lines.push(line);line='';units=0;}
      line+=c;units+=add;
    }
    lines.push(line);
  }
  const chunks:string[]=[];
  for(let i=0;i<lines.length;i+=8)chunks.push(lines.slice(i,i+8).join('\n'));
  return chunks;
}

const css=`
*{box-sizing:border-box}body{margin:0;background:#e7e6e2;color:#182c31;font:14px system-ui,sans-serif}
section{background:white;width:min(100%,210mm);padding:12mm;margin:14px auto}
header,footer{display:flex;justify-content:space-between;align-items:center;gap:12px}
header{border-bottom:2px solid;padding-bottom:10px}h1{font-size:21px;margin:0}
article{display:grid;grid-template-columns:36% minmax(0,1fr);gap:6mm;align-items:center;min-height:72mm;border-bottom:1px solid #a4b2b2;padding:5mm 0;break-inside:avoid}
figure{margin:0;text-align:center;color:#645348;background:#f1f1ee;padding:5px}
img{max-width:100%;max-height:56mm;object-fit:contain}
b{font-size:14px;color:#8a451f}p{white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4;font-family:monospace;font-size:13px;line-height:1.55;margin:8px 0 0}
footer{padding-top:10px;font-size:11px}
@media screen and (max-width:600px){section{padding:16px}header,footer{flex-wrap:wrap}article{grid-template-columns:1fr;gap:10px}}
@page{size:A4 portrait;margin:12mm}
@media print{body{background:#fff}section{margin:0;padding:0;width:auto;break-after:page}section:last-child{break-after:auto}}
`;
type Fragment={shot:ReviewShot;text:string;part:number};
export class SheetLimit extends Error{}
export function renderReviewSheets(shots:ReviewShot[]){
  const pages:Fragment[][]=[];
  let length=0;
  for(const shot of shots){
    if(!Number.isSafeInteger(shot.number)||shot.number<=0)continue;
    if(shot.dialogue.length>32000)throw new SheetLimit();
    for(const [part,text] of dialogueBlocks(shot.dialogue||'（无对白）').entries()){
      const page=pages[pages.length-1];
      if(!page||page.length===3||page[0].shot.scene!==shot.scene)pages.push([]);
      pages[pages.length-1].push({shot,text,part});
      length+=text.length+(part?0:shot.jpeg?.length??0);
      if(pages.length>500||length>32*1024*1024)throw new SheetLimit();
    }
  }
  const rows=pages.map((page,i)=>{
    const n=page[0].shot.scene;
    const label=n&&Number.isSafeInteger(n)&&n>0?'第 '+n+' 场':'场次待核对';
    return '<section><header><h1>连续故事板</h1><b>'+label+' · 第 '+(i+1)+' / '+pages.length+' 页</b></header>'+
      page.map(({shot:s,text,part})=>{
        const picture=part?'接上段':s.jpeg&&/^[A-Za-z0-9+/]+=*$/.test(s.jpeg)
          ?'<img src="data:image/jpeg;base64,'+s.jpeg+'" alt="第 '+s.number+' 镜">':escapeHTML(s.missing||'暂无本地图');
        const duration=s.seconds&&Number.isFinite(s.seconds)&&s.seconds>0?s.seconds+' 秒':'时长待定';
        return '<article><figure>'+picture+'</figure><div><b>第 '+s.number+' 镜 · '+(part?'续 '+part:duration)+
          '</b><p>'+escapeHTML(text)+'</p></div></article>';
      }).join('')+'<footer><span>内部审片 · 仅含当前分镜和主稿对白</span><span>审片意见 __________________</span></footer></section>';
  });
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'+
    '<title>连续故事板</title><style>'+css+'</style></head><body>'+rows.join('')+'</body></html>';
}
