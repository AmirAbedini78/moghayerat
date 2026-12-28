import {ExcelFormula,columnName} from './operations.mjs';
import {latin} from './engine.mjs';
import {el} from './audit.mjs';

import {evaluateFormula} from './formula-engine.mjs';
export function evaluateExpression(expression,getCell) {
  return evaluateFormula(expression,getCell);
}

export class SheetEditor {
  constructor(table,mount,{onChange=()=>{},reference=null,headerControl=null}={}) {
    this.table=table;this.mount=mount;this.onChange=onChange;this.reference=reference;
    this.undoStack=[];this.redoStack=[];this.log=[];this.page=0;this.selection=null;
    this.headerControl=headerControl;
    this.phone=matchMedia('(max-width:1024px)');
    this.onPhone=()=>{if(this.mount.isConnected)this.render();};
    this.phone.addEventListener('change',this.onPhone);
    this.render();
  }
  raw(value) {return value instanceof ExcelFormula?'='+value.expression:String(value??'');}
  recalculate() {
    const visited=new Set(),active=new Set(),errors=[];
    const cell=(r,c,reference=false)=>{
      if(reference){if(!this.reference||r<0||c<0||r>=this.reference.rows.length||c>=this.reference.headers.length)throw Error('ارجاع خارج از مرجع');return this.reference.rows[r][c]??'';}
      if(r<0||c<0||r>=this.table.rows.length||c>=this.table.headers.length)throw Error('ارجاع خارج از جدول');
      const value=this.table.rows[r][c];
      if(!(value instanceof ExcelFormula))return value??'';
      const key=r+':'+c;
      if(active.has(key))throw Error('ارجاع دوری');
      if(visited.has(key))return value.value;
      active.add(key);
      try {
        const ref=/^'مرجع'!([A-Z]+)(\d+)$/.exec(value.expression);
        if(ref&&this.reference) {
          const column=[...ref[1]].reduce((n,l)=>n*26+l.charCodeAt(0)-64,0)-1;
          value.value=this.reference.rows[Number(ref[2])-2]?.[column]??'';
        } else value.value=evaluateExpression(value.expression,cell);
        visited.add(key);return value.value;
      } finally {active.delete(key);}
    };
    this.table.rows.forEach((row,r)=>row.forEach((value,c)=>{
      if(value instanceof ExcelFormula)try{cell(r,c);}catch(error){value.value='';errors.push(columnName(c)+(r+2)+' · '+error.message);}
    }));
    return errors;
  }
  commit(r,c,text) {
    const before=this.raw(this.table.rows[r][c]);
    if(text===before)return;
    const after=text;
    this.table.rows[r][c]=text.startsWith('=')?new ExcelFormula(text.slice(1),''):text;
    const errors=this.recalculate();
    this.undoStack.push({r,c,before,after});this.redoStack=[];
    this.log.push({at:new Date().toISOString(),cell:columnName(c)+(r+2),before,after});
    this.onChange(this.log);
    this.render(errors[0]??'تغییر ذخیره و فرمول‌های وابسته محاسبه شدند.');
  }
  moveHistory(undo) {
    const source=undo?this.undoStack:this.redoStack,target=undo?this.redoStack:this.undoStack;
    const change=source.pop();if(!change)return;
    const text=undo?change.before:change.after;
    this.table.rows[change.r][change.c]=text.startsWith('=')?new ExcelFormula(text.slice(1),''):text;
    target.push(change);this.recalculate();
    this.log.push({at:new Date().toISOString(),cell:columnName(change.c)+(change.r+2),
      before:undo?change.after:change.before,after:text,action:undo?'undo':'redo'});
    this.onChange(this.log);this.render();
  }
  render(message='') {
    const root=el('section',undefined,'sheet-editor');
    const toolbar=el('div',undefined,'sheet-toolbar');
    const undo=el('button','بازگردانی','secondary'),redo=el('button','اجرای مجدد','secondary');
    undo.type=redo.type='button';undo.disabled=!this.undoStack.length;redo.disabled=!this.redoStack.length;
    undo.onclick=()=>this.moveHistory(true);redo.onclick=()=>this.moveHistory(false);
    const address=el('strong','سلول','sheet-address'),formula=el('input');
    formula.className='sheet-formula';
    formula.setAttribute('aria-label','مقدار یا فرمول سلول انتخابی');
    formula.placeholder='سلول را انتخاب کنید؛ مثال =B2*1.2';formula.dir='ltr';formula.disabled=true;
    formula.addEventListener('keydown',event=>{
      if(event.key==='Enter'&&this.selection){event.preventDefault();this.commit(...this.selection,formula.value);}
    });
    const historyButtons=el('div',undefined,'sheet-history-actions');
    historyButtons.append(undo,redo);
    toolbar.append(historyButtons,address,formula);
    const size=40;
    const bind=(input,r,c,original)=>{
      input.value=original instanceof ExcelFormula?String(original.value):String(original??'');
      input.setAttribute('aria-label',columnName(c)+(r+2));
      if(original instanceof ExcelFormula)input.className='formula-cell';
      input.onfocus=()=>{
        this.selection=[r,c];address.textContent=columnName(c)+(r+2);
        formula.disabled=false;formula.value=this.raw(this.table.rows[r][c]);
      };
      input.onchange=()=>this.commit(r,c,input.value);
      input.onkeydown=event=>{
        if(event.key==='F2'){event.preventDefault();formula.focus();}
        if(event.key==='Enter'){event.preventDefault();input.onchange=null;this.commit(r,c,input.value);input.blur();}
      };
    };
    let surface;
    if(this.phone.matches){
      surface=el('div',undefined,'sheet-rows');
      surface.setAttribute('aria-label','ویرایشگر '+this.table.name);
      this.table.rows.slice(this.page*size,(this.page+1)*size).forEach((row,offset)=>{
        const r=this.page*size+offset,card=el('article',undefined,'sheet-row');
        card.append(el('strong','ردیف '+(r+2)));
        this.table.headers.forEach((name,c)=>{
          const field=el('label',undefined,'sheet-row-field');
          const input=el('input');
          bind(input,r,c,row[c]);
          field.append(el('span',name||('ستون '+(c+1))),input);
          card.append(field);
        });
        surface.append(card);
      });
    } else {
      const wrap=el('div',undefined,'table-wrap'),grid=el('table');
      grid.setAttribute('aria-label','ویرایشگر '+this.table.name);
      const header=grid.createTHead().insertRow();
      header.append(el('th','ردیف'));
      this.table.headers.forEach((name,c)=>{const cell=el('th',columnName(c)+' · '+name);cell.scope='col';const control=this.headerControl?.(c);if(control)cell.append(control);header.append(cell);});
      const body=grid.createTBody();
      this.table.rows.slice(this.page*size,(this.page+1)*size).forEach((row,offset)=>{
        const r=this.page*size+offset,tr=body.insertRow();
        tr.append(el('th',String(r+2)));
        this.table.headers.forEach((_,c)=>{
          const td=tr.insertCell(),input=el('input');
          bind(input,r,c,row[c]);
          td.append(input);
        });
      });
      wrap.append(grid);
      surface=wrap;
    }
    const navigation=el('div',undefined,'sheet-pager');
    const prev=el('button','صفحه قبل','secondary'),next=el('button','صفحه بعد','secondary');
    prev.type=next.type='button';prev.disabled=this.page===0;next.disabled=(this.page+1)*size>=this.table.rows.length;
    prev.onclick=()=>{this.page--;this.render();};next.onclick=()=>{this.page++;this.render();};
    navigation.append(prev,el('span','صفحه '+(this.page+1)+' از '+Math.max(1,Math.ceil(this.table.rows.length/size))),next);
    const status=el('p',message,'sheet-status');status.setAttribute('role','status');
    const history=el('details',undefined,'sheet-history'),list=el('ol');
    history.append(el('summary','تاریخچه ویرایش سلول‌ها ('+this.log.length+')'));
    for(const entry of this.log.slice(-40)){
      const item=el('li'),code=el('code',entry.cell+' · '+entry.before+' → '+entry.after);
      code.dir='ltr';item.append(code);list.append(item);
    }
    history.append(list);
    root.append(toolbar,surface,navigation,status,history);this.mount.replaceChildren(root);
  }
}
