import type {FocusBox} from './board-focus';
import { detectTextInFrame } from './text-in-frame';
import { storyboardText } from './storyboard-text';

export const proofLabels={sign:'招牌',dialogue:'对白',title:'标题'};
export type ProofKind=keyof typeof proofLabels;
export type ProofLine={kind:ProofKind;expected:string;observed:string};
export type Proof={lines:ProofLine[];returned:boolean};
export type BoardNote={ revision:string;proofRevision?:string;proof?:Proof;focus?:FocusBox[] };
export type ProofBoard={ id:string;shotNumber:number;mediaUrls?:string[];data?:Record<string,unknown>;boardNote?:BoardNote };

export function firstMismatch(expected:string,observed:string){
  const [a,b]=[expected,observed].map(s=>Array.from(s.replace(/\r\n?/g,'\n').normalize('NFC')));
  let i=0;
  while(i<a.length&&a[i]===b[i])i++;
  return i===a.length&&i===b.length?null:{index:i+1,expected:a[i]??'（结束）',observed:b[i]??'（结束）'};
}

export function parseProof(raw:unknown):Proof|undefined {
  const p=raw as Proof;
  if(typeof p?.returned!=='boolean'||!Array.isArray(p.lines)||p.lines.length>16)return;
  const lines:ProofLine[]=[];
  for(const l of p.lines){
    if(!l||typeof l.kind!=='string'||!Object.hasOwn(proofLabels,l.kind)||typeof l.expected!=='string'||
       !l.expected.trim()||l.expected.length>2000||typeof l.observed!=='string'||l.observed.length>2000)return;
    lines.push({kind:l.kind,expected:l.expected,observed:l.observed});
  }
  if(p.returned&&!lines.some(l=>firstMismatch(l.expected,l.observed)))return;
  return {lines,returned:p.returned};
}

export function suggestedProof(board:ProofBoard,script?:{dialogue?:string;onScreenText?:string}):ProofLine[] {
  const text=board.data?.onScreenText??script?.onScreenText;
  const need=detectTextInFrame({description:storyboardText(board.data),onScreenText:typeof text==='string'?text:undefined});
  const lines:ProofLine[]=[];
  if(need.text && need.text.length<=2000)
    lines.push({kind:need.kind==='signage'?'sign':need.kind==='dialogue-box'?'dialogue':'title',expected:need.text,observed:''});
  return lines;
}
