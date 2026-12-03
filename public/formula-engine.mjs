import {latin} from './engine.mjs';

export const supportedFunctions=['IF','IFERROR','AND','OR','NOT','SUM','AVERAGE','MIN','MAX','COUNT','COUNTA',
  'ROUND','ABS','LEN','TRIM','UPPER','LOWER','LEFT','RIGHT','MID','CONCAT','CONCATENATE','SUMIF','COUNTIF','XLOOKUP'];
export function number(value) {
  if(typeof value==='number'&&Number.isFinite(value))return value;
  if(typeof value==='boolean')return Number(value);
  const text=latin(value).replace(/[,٬\s]/g,'').replace('٫','.');
  if(text==='')return 0;
  if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text))throw Error('مقدار عددی لازم است');
  const result=Number(text);
  if(!Number.isFinite(result)||Math.abs(result)>=1e15)throw Error('عدد خارج از محدوده');
  return result;
}
export function compileFormula(raw) {
  if(typeof raw!=='string'||raw.length>1200)throw Error('فرمول طولانی یا نامعتبر');
  const source=raw.startsWith('=')?raw.slice(1):raw;
  const pattern=/\s+|"(?:[^"]|"")*"|'مرجع'!\$?[A-Z]{1,3}\$?[1-9]\d*|\$?[A-Z]{1,3}\$?[1-9]\d*|\d+(?:\.\d*)?|\.\d+|[A-Z_][A-Z_0-9.]*|<>|<=|>=|[()+*/^&,:;=<>-]/giy;
  const tokens=[];let position=0;
  while(position<source.length){
    pattern.lastIndex=position;const match=pattern.exec(source);
    if(!match||match.index!==position)throw Error('بخشی از فرمول پشتیبانی نمی‌شود');
    position=pattern.lastIndex;
    if(!/^\s+$/.test(match[0]))tokens.push(match[0]);
    if(tokens.length>300)throw Error('فرمول بیش از حد پیچیده');
  }
  let index=0,depth=0;
  const precedence={'=':1,'<>':1,'<':1,'>':1,'<=':1,'>=':1,'&':2,'+':3,'-':3,'*':4,'/':4,'^':5};
  function expression(min=0){
    if(++depth>40)throw Error('فرمول تو در تو بیش از حد');
    let left=atom();
    while(Object.hasOwn(precedence,tokens[index])&&precedence[tokens[index]]>=min){
      const op=tokens[index++],right=expression(precedence[op]+(op==='^'?0:1));
      left={kind:'binary',op,left,right};
    }
    depth--;return left;
  }
  function atom(){
    const token=tokens[index++];
    if(token===undefined)throw Error('فرمول ناقص');
    if(token==='+'||token==='-')return {kind:'unary',op:token,value:atom()};
    if(token==='('){const result=expression();if(tokens[index++]!==')')throw Error('پرانتز بسته لازم است');return result;}
    if(token.startsWith('"'))return {kind:'literal',value:token.slice(1,-1).replaceAll('""','"')};
    if(/^\d|^\./.test(token))return {kind:'literal',value:Number(token)};
    if(/^(TRUE|FALSE)$/i.test(token))return {kind:'literal',value:token.toUpperCase()==='TRUE'};
    if(/^('مرجع'!)?\$?[A-Z]+\$?\d+$/i.test(token)){
      const result={kind:'cell',address:token};
      if(tokens[index]!==':')return result;
      index++;
      const end=tokens[index++];
      if(!/^(?:'مرجع'!)?\$?[A-Z]+\$?\d+$/i.test(end??''))throw Error('بازه نامعتبر');
      return {kind:'range',start:token,end};
    }
    const name=token.toUpperCase();
    if(!supportedFunctions.includes(name)||tokens[index++]!=='(')throw Error('تابع پشتیبانی نمی‌شود: '+name);
    const args=[];
    if(tokens[index]!==')'){
      do{args.push(expression());}while(tokens[index]===','||tokens[index]===';' ? (index++,true):false);
    }
    if(tokens[index++]!==')')throw Error('پرانتز بسته لازم است');
    return {kind:'function',name,args};
  }
  const tree=expression();
  if(index!==tokens.length)throw Error('ادامه فرمول نامعتبر');
  return tree;
}
export function address(raw,defaultReference=false) {
  const match=/^('مرجع'!)?\$?([A-Z]+)\$?(\d+)$/i.exec(raw);
  if(!match)throw Error('آدرس سلول نامعتبر');
  return {reference:!!match[1]||defaultReference,row:Number(match[3])-2,
    column:[...match[2].toUpperCase()].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1};
}
const flatten=values=>values.flat(Infinity);
const bool=value=>typeof value==='string'?value!==''&&value.toUpperCase()!=='FALSE':!!value;
function compare(a,b){
  try{return Math.sign(number(a)-number(b));}catch{return String(a??'').toLocaleLowerCase().localeCompare(String(b??'').toLocaleLowerCase());}
}
function criteria(value,test){
  const match=/^(<=|>=|<>|=|<|>)(.*)$/.exec(String(test));
  const op=match?.[1]??'=',right=match?.[2]??test,result=compare(value,right);
  return {'=':result===0,'<>':result!==0,'<':result<0,'>':result>0,'<=':result<=0,'>=':result>=0}[op];
}
export function evaluateTree(tree,getCell){
  let budget=200000;
  function run(node){
    if(--budget<0)throw Error('سقف محاسبه فرمول');
    if(node.kind==='literal')return node.value;
    if(node.kind==='cell'){const a=address(node.address);return getCell(a.row,a.column,a.reference);}
    if(node.kind==='range'){
      const a=address(node.start),b=address(node.end,a.reference);
      if(a.reference!==b.reference||b.row<a.row||b.column<a.column||((b.row-a.row+1)*(b.column-a.column+1))>24000)throw Error('بازه خارج از محدوده');
      const values=[];
      for(let r=a.row;r<=b.row;r++)for(let c=a.column;c<=b.column;c++)values.push(getCell(r,c,a.reference));
      return values;
    }
    if(node.kind==='unary')return (node.op==='-'?-1:1)*number(run(node.value));
    if(node.kind==='binary'){
      const a=run(node.left),b=run(node.right);
      if(node.op==='&')return String(a??'')+String(b??'');
      if(['=','<>','<','>','<=','>='].includes(node.op))return criteria(a,node.op+String(b));
      const x=number(a),y=number(b);
      if(node.op==='/'&&y===0)throw Error('تقسیم بر صفر');
      const result={'+':()=>x+y,'-':()=>x-y,'*':()=>x*y,'/':()=>x/y,'^':()=>x**y}[node.op]();
      if(!Number.isFinite(result)||Math.abs(result)>=1e15)throw Error('نتیجه خارج از محدوده');
      return result;
    }
    const args=node.args,name=node.name;
    const count=(min,max=min)=>{if(args.length<min||args.length>max)throw Error('تعداد ورودی تابع نامعتبر');};
    if(name==='IF'){count(2,3);return bool(run(args[0]))?run(args[1]):args[2]?run(args[2]):false;}
    if(name==='IFERROR'){count(2);try{return run(args[0]);}catch{return run(args[1]);}}
    if(name==='XLOOKUP'){
      count(3,4);const target=run(args[0]),keys=flatten([run(args[1])]),values=flatten([run(args[2])]);
      if(keys.length!==values.length)throw Error('طول بازه‌ها متفاوت است');
      const found=keys.findIndex(key=>typeof key===typeof target && (typeof key==='string'?key.toLocaleLowerCase()===target.toLocaleLowerCase():key===target));
      if(found<0){if(args[3])return run(args[3]);throw Error('کد پیدا نشد');}
      return values[found];
    }
    const values=args.map(run),all=flatten(values);
    if(name==='SUMIF'||name==='COUNTIF'){
      count(name==='COUNTIF'?2:3);const keys=flatten([values[0]]),result=name==='SUMIF'?flatten([values[2]]):keys;
      if(keys.length!==result.length)throw Error('طول بازه‌ها متفاوت است');
      return keys.reduce((sum,key,i)=>criteria(key,values[1])?sum+(name==='COUNTIF'?1:number(result[i])):sum,0);
    }
    if(['SUM','AVERAGE','MIN','MAX','COUNT','COUNTA'].includes(name)){
      count(1,40);
      if(name==='COUNTA')return all.filter(v=>v!==''&&v!==null&&v!==undefined).length;
      const nums=all.filter(v=>v!==''&&v!==null&&v!==undefined).flatMap(v=>{try{return [number(v)];}catch{return [];}});
      if(name==='COUNT')return nums.length;
      if(name==='SUM')return nums.reduce((a,b)=>a+b,0);
      if(!nums.length)throw Error('مقدار عددی در بازه نیست');
      if(name==='AVERAGE')return nums.reduce((a,b)=>a+b,0)/nums.length;
      return name==='MIN'?Math.min(...nums):Math.max(...nums);
    }
    if(name==='AND'||name==='OR'){count(1,40);return name==='AND'?all.every(bool):all.some(bool);}
    if(name==='NOT'){count(1);return !bool(values[0]);}
    if(name==='ROUND'){count(2);const n=number(values[1]);if(!Number.isInteger(n)||Math.abs(n)>12)throw Error('دقت نامعتبر');return Number(Math.round(Number(number(values[0])+'e'+n))+'e'+(-n));}
    if(name==='ABS'){count(1);return Math.abs(number(values[0]));}
    if(name==='CONCAT'||name==='CONCATENATE'){count(1,40);return all.map(v=>String(v??'')).join('');}
    if(['LEN','TRIM','UPPER','LOWER'].includes(name)){
      count(1);const value=String(values[0]??'');
      return {LEN:()=>value.length,TRIM:()=>value.trim().replace(/ +/g,' '),UPPER:()=>value.toUpperCase(),LOWER:()=>value.toLowerCase()}[name]();
    }
    if(name==='LEFT'||name==='RIGHT'){
      count(1,2);const n=args[1]?number(values[1]):1;if(n<0||!Number.isInteger(n))throw Error('طول نامعتبر');
      return name==='LEFT'?String(values[0]??'').slice(0,n):n?String(values[0]??'').slice(-n):'';
    }
    if(name==='MID'){
      count(3);const start=number(values[1]),length=number(values[2]);
      if(start<1||length<0||!Number.isInteger(start)||!Number.isInteger(length))throw Error('محدوده متن نامعتبر');
      return String(values[0]??'').slice(start-1,start-1+length);
    }
    throw Error('تابع قابل اجرا نیست');
  }
  return run(tree);
}
export function evaluateFormula(expression,getCell){
  return evaluateTree(compileFormula(expression),getCell);
}
export function fillRowFormula(formula,rowOffset) {
  // Quoted text is preserved, and absolute row references remain fixed.
  return formula.replace(/"(?:[^"]|"")*"|(\$?[A-Z]{1,3})(\$?)([1-9]\d*)/gi,(full,col,fixed,row)=>{
    if(!col||fixed)return full;
    return col+(Number(row)+rowOffset);
  });
}
