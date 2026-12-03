const fa = new Intl.NumberFormat('fa-IR');
export function guideAnswer(question, result, current, comparison) {
  const q = question.normalize('NFKC').replaceAll('ي','ی').replaceAll('ك','ک').replace(/[\u200c\u200d]/g,' ').trim();
  if (!q) return 'سؤال خود را بنویسید.';
  const matched=fa.format(result.matched.length), review=fa.format(result.candidates.size);
  const errors=fa.format(current.bank.errors.length+current.book.errors.length);
  const bank=fa.format(comparison.differences.filter(r=>r.kind==='bank'||r.kind==='review').length);
  const book=fa.format(comparison.differences.filter(r=>r.kind==='book').length);
  const diff=fa.format(comparison.differences.filter(r=>r.kind==='amount').length);
  if (/مانده/.test(q)) return 'این گزارش تراکنش‌ها را مقایسه می‌کند و برای نتیجه‌گیری دربارهٔ ماندهٔ حساب کافی نیست.';
  if (/اختلاف مبلغ|مبلغ متفاوت/.test(q)) return diff+' مورد با شناسهٔ یکسان و مبلغ متفاوت علامت خورده است؛ این‌ها تطبیق قطعی نیستند. مبلغ هر طرف و روش محاسبه را در جزئیات همان ردیف ببینید.';
  if (/فقط.*بانک|فقط.*دفتر/.test(q)) return 'ردیف بدون متناظر تأییدشده: '+bank+' در بانک و '+book+' در دفتر، جدا از اختلاف‌های مبلغ. موارد مبهم نیز در گزارش برچسب جدا دارند.';
  if (/خطا|نامعتبر/.test(q)) return errors+' ردیف خطای داده دارد. علت هر خطا را از جزئیات ردیف یا فیلتر «خطاهای خواندن» ببینید.';
  if (/تکرار|مبهم|دستی/.test(q)) return review+' ردیف بانک جفت پیشنهادی دارد. در «بررسی دستی»، جزئیات طرف دفتر را پیش از تأیید مقایسه کنید.';
  if (/خلاصه|نتیجه|چند.*تطبیق|گزارش/.test(q)) return matched+' جفت تطبیق‌شده، '+diff+' اختلاف مبلغ، '+bank+' ردیف بدون متناظر تأییدشده در بانک و '+book+' در دفتر. خطای داده: '+errors+'.';
  return 'این راهنما به سؤال‌های مربوط به خلاصه، اختلاف مبلغ، ردیف‌های بدون متناظر، خطاهای داده و بررسی دستی پاسخ می‌دهد. مثلاً بپرسید: «چند اختلاف مبلغ پیدا شد؟»';
}
