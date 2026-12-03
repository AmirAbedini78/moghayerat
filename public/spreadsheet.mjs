import {MAX_ROWS, MAX_FILE} from './engine.mjs';
const MAX_XML = 14 * 1024 * 1024;
const MAX_COLS = 80;
const utf8 = new TextDecoder('utf-8',{fatal:true});
function rowLimit(rows) {
  if (rows.length > MAX_ROWS+1) throw Error('هر فایل می‌تواند حداکثر ۱۲٬۰۰۰ ردیف داده داشته باشد.');
}
export function csvRows(input) {
  input=input.replace(/^\uFEFF/,'');
  function parse(separator) {
    const rows=[]; let cells=[], field='', quoted=false, closed=false;
    for (let i=0;i<input.length;i++) {
      const c=input[i];
      if (quoted) {
        if (c==='"' && input[i+1]==='"') {field+='"';i++;}
        else if (c==='"') {quoted=false;closed=true;}
        else field+=c;
        continue;
      }
      if (closed && c!==separator && c!=='\r' && c!=='\n') throw Error('ساختار CSV معتبر نیست.');
      if (c==='"') {
        if (field) throw Error('نقل‌قول در CSV باید ابتدای فیلد باشد.');
        quoted=true;continue;
      }
      if (c===separator || c==='\r' || c==='\n') {
        cells.push(field);field='';closed=false;
        if (cells.length>MAX_COLS) throw Error('فایل نباید بیش از ۸۰ ستون داشته باشد.');
        if (c===separator) continue;
        if (c==='\r' && input[i+1]==='\n') i++;
        rows.push({number:rows.length+1,cells});cells=[];
        rowLimit(rows);
      } else field+=c;
    }
    if (quoted) throw Error('نقل‌قول در فایل CSV بسته نشده است.');
    if (field || closed || cells.length) {
      cells.push(field);
      if (cells.length>MAX_COLS) throw Error('فایل نباید بیش از ۸۰ ستون داشته باشد.');
      rows.push({number:rows.length+1,cells});
      rowLimit(rows);
    }
    return rows;
  }
  const delimiters=[',',';','\t'];
  const widths=delimiters.map(()=>[]);
  let inQuote=false, counts=[0,0,0];
  function sampleRow() {
    counts.forEach((count,i)=>{if(count) widths[i].push(count);});
    counts=[0,0,0];
  }
  let sampled=0;
  for (let i=0;i<input.length && sampled<15;i++) {
    const c=input[i];
    if (c==='"') {
      if (inQuote && input[i+1]==='"') i++;
      else inQuote=!inQuote;
    } else if (!inQuote) {
      const j=delimiters.indexOf(c);
      if (j>=0) counts[j]++;
      else if (c==='\n' || c==='\r') {
        sampleRow();sampled++;
        if (c==='\r' && input[i+1]==='\n') i++;
      }
    }
  }
  sampleRow();
  const score=widths.map(sample=>{
    const frequencies=new Map();
    sample.forEach(width=>frequencies.set(width,(frequencies.get(width)??0)+1));
    return Math.max(0,...frequencies.values());
  });
  return parse(delimiters[score.indexOf(Math.max(...score))]);
}
function xml(text) {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error('ساختار XML فایل پشتیبانی نمی‌شود.');
  const doc = new DOMParser().parseFromString(text,'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw Error('ساختار داخلی Excel نامعتبر است.');
  return doc;
}
const elements = (node,name) => [...node.getElementsByTagNameNS('*',name)];
function unzip(buffer) {
  const view=new DataView(buffer);
  const u16=i=>view.getUint16(i,true), u32=i=>view.getUint32(i,true);
  let end=view.byteLength-22;
  while(end>=Math.max(0,view.byteLength-65557) &&
    (u32(end)!==0x06054b50 || end+22+u16(end+20)!==view.byteLength)) end--;
  if (end<Math.max(0,view.byteLength-65557) || u16(end+4) || u16(end+6)) throw Error('فایل XLSX معتبر نیست.');
  const total=u16(end+10), entries=new Map();
  if (total>512) throw Error('تعداد اجزای فایل اکسل بیش از حد مجاز است.');
  let offset=u32(end+16);
  for(let i=0;i<total;i++) {
    if (offset+46>end || u32(offset)!==0x02014b50) throw Error('فهرست فایل اکسل نامعتبر است.');
    const nameLength=u16(offset+28);
    const name=utf8.decode(new Uint8Array(buffer,offset+46,nameLength));
    if (entries.has(name)) throw Error('ساختار تکراری در فایل اکسل.');
    entries.set(name,{flags:u16(offset+8),method:u16(offset+10),compressed:u32(offset+20),size:u32(offset+24),local:u32(offset+42)});
    offset+=46+nameLength+u16(offset+30)+u16(offset+32);
  }
  return async name=>{
    const entry=entries.get(name);
    if (!entry) return null;
    const {flags, method, compressed, size, local}=entry;
    if (size>MAX_XML || local+30>end || u32(local)!==0x04034b50 || (flags&1) || ![0,8].includes(method)) {
      throw Error('فایل اکسل رمزگذاری‌شده، آسیب‌دیده یا بزرگ است.');
    }
    const start=local+30+u16(local+26)+u16(local+28);
    if (start+compressed>end || (method===0 && size!==compressed)) throw Error('اندازهٔ داخلی فایل اکسل نامعتبر است.');
    const raw=new Uint8Array(buffer,start,compressed);
    if (method===0) return utf8.decode(raw);
    const reader=new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const result=new Uint8Array(size);let count=0;
    for (;;) {
      const {value,done}=await reader.read();
      if (done) break;
      if (count+value.length>size) {
        await reader.cancel();
        throw Error('اندازهٔ داخلی فایل اکسل نامعتبر است.');
      }
      result.set(value,count);count+=value.length;
    }
    if (count!==size) throw Error('ساختار فشردهٔ فایل اکسل ناقص است.');
    return utf8.decode(result);
  };
}
const inline = node => elements(node,'t').filter(t=>t.parentNode.localName!=='rPh').map(t=>t.textContent).join('');
export async function workbook(file) {
  if (!file.size || file.size>MAX_FILE) throw Error('فایل باید حداکثر ۸ مگابایت باشد و خالی نباشد.');
  const buffer=await file.arrayBuffer();
  if (/\.csv$/i.test(file.name)) {
    let source;
    try {
      const bom=new Uint8Array(buffer,0,Math.min(2,buffer.byteLength));
      source=bom[0]===255&&bom[1]===254 ? new TextDecoder('utf-16le').decode(buffer) :
        bom[0]===254&&bom[1]===255 ? new TextDecoder('utf-16be').decode(buffer) : utf8.decode(buffer);
    } catch {source=new TextDecoder('windows-1256').decode(buffer);}
    const rows=csvRows(source);
    return { sheets:['CSV'], epoch1904:false, read:async()=>rows };
  }
  if (!/\.xlsx$/i.test(file.name)) throw Error('فقط فایل XLSX یا CSV انتخاب کنید.');
  const read=unzip(buffer);
  const wb=xml(await read('xl/workbook.xml') ?? '');
  const rel=xml(await read('xl/_rels/workbook.xml.rels') ?? '');
  const rels=new Map(elements(rel,'Relationship').filter(r=>r.getAttribute('TargetMode')!=='External' &&
    r.getAttribute('Type')?.endsWith('/worksheet')).map(r=>[r.getAttribute('Id'),r.getAttribute('Target')]));
  const records=elements(wb,'sheet').map(s=>({
    name:s.getAttribute('name'),
    path:rels.get([...s.attributes].find(a=>a.localName==='id')?.value)
  })).filter(r=>r.path);
  if (!records.length) throw Error('شیت قابل خواندن یافت نشد.');
  const stringsSource=await read('xl/sharedStrings.xml');
  const strings=stringsSource===null ? [] : elements(xml(stringsSource),'si').map(inline);
  const epoch1904=['1','true'].includes(elements(wb,'workbookPr')[0]?.getAttribute('date1904'));
  return {sheets:records.map(r=>r.name),epoch1904,read:async (selected,{typed=false}={})=>{
    const target=records[selected].path.replace(/^\//,'');
    const path=target.startsWith('xl/') ? target : 'xl/'+target;
    if (!/^xl\/worksheets\/[\w.-]+\.xml$/.test(path)) throw Error('مسیر شیت در این فایل پشتیبانی نمی‌شود.');
    const doc=xml(await read(path) ?? '');
    const source=elements(doc,'row');
    rowLimit(source);
    return source.map((r,i)=>{
      const cells=[];
      elements(r,'c').forEach((c,j)=>{
        const letters=c.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
        const col=letters?[...letters].reduce((n,x)=>n*26+x.charCodeAt(0)-64,0)-1:j;
        if (col>=MAX_COLS) return;
        const type=c.getAttribute('t'), raw=elements(c,'v')[0]?.textContent;
        cells[col]=type==='s'?(strings[Number(raw)]??''):type==='inlineStr'?inline(c):raw??'';
        if (typed && raw && (!type || type==='n') && Number.isFinite(Number(raw))) cells[col]=Number(raw);
        if (typed && type==='b') cells[col]=raw==='1';
      });
      return {number:Number(r.getAttribute('r')||i+1),cells};
    });
  }};
}
