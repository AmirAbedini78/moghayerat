import { columnName, ExcelFormula } from './operations.mjs';
const declaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packages='http://schemas.openxmlformats.org/package/2006/relationships';
const escape = s => String(s ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
export async function exportSheets(sheets) {
  const zip=new globalThis.JSZip();
  zip.file('[Content_Types].xml',declaration+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+sheets.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')+'</Types>');
  zip.file('_rels/.rels',declaration+'<Relationships xmlns="'+packages+'"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('xl/workbook.xml',declaration+'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><bookViews><workbookView/></bookViews><sheets>'+sheets.map(([name],i)=>'<sheet name="'+escape(name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels',declaration+'<Relationships xmlns="'+packages+'">'+sheets.map((_,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')+'</Relationships>');
  sheets.forEach(([,rows],i)=>{
    const content=rows.map((row,r)=>'<row r="'+(r+1)+'">'+row.map((v,c)=>{
      const addr=columnName(c)+(r+1);
      if (v instanceof ExcelFormula) {
        const type=typeof v.value==='number'?'n':typeof v.value==='boolean'?'b':'str';
        const value=type==='b'?Number(v.value):v.value;
        return '<c r="'+addr+'" t="'+type+'"><f>'+escape(v.expression)+'</f><v>'+escape(value)+'</v></c>';
      }
      if (typeof v==='boolean') return '<c r="'+addr+'" t="b"><v>'+Number(v)+'</v></c>';
      return typeof v==='bigint'||typeof v==='number' ? '<c r="'+addr+'" t="n"><v>'+v+'</v></c>' :
        '<c r="'+addr+'" t="inlineStr"><is><t xml:space="preserve">'+escape(v)+'</t></is></c>';
    }).join('')+'</row>').join('');
    zip.file('xl/worksheets/sheet'+(i+1)+'.xml',declaration+'<worksheet xmlns="'+ns+'"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews><sheetData>'+content+'</sheetData></worksheet>');
  });
  return zip.generateAsync({type:'blob',compression:'DEFLATE',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
