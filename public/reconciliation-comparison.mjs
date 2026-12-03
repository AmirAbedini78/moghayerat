// Presentation only: an amount discrepancy is not a confirmed match.
export function comparisonRows(result, current) {
  function countRefs(rows) {
    const counts = new Map();
    for (const {ref} of rows) if (ref) counts.set(ref, (counts.get(ref) ?? 0) + 1);
    return counts;
  }
  const bankRefs = countRefs(current.bank.clean);
  const bookRefs = countRefs(current.book.clean);
  const openBook = new Map(result.right.filter(row => row.ref && bookRefs.get(row.ref) === 1).map(row => [row.ref, row]));
  const shownBook = new Set();
  const differences = [];
  for (const bank of result.left) {
    const book = bankRefs.get(bank.ref) === 1 ? openBook.get(bank.ref) : null;
    if (book && bank.amount !== book.amount && (bank.amount > 0n) === (book.amount > 0n) &&
        Math.abs(bank.date - book.date) <= current.window) {
      shownBook.add(book.i);
      differences.push({bank, book, kind:'amount'});
    } else differences.push({bank, kind:result.candidates.has(bank.i) ? 'review' : 'bank'});
  }
  for (const book of result.right) if (!shownBook.has(book.i)) differences.push({book, kind:'book'});
  for (const bank of current.bank.errors) differences.push({bank, kind:'error'});
  for (const book of current.book.errors) differences.push({book, kind:'error'});
  const matched = result.matched.map(pair => ({...pair, kind:'matched'}));
  return {differences, all:[...differences, ...matched]};
}
