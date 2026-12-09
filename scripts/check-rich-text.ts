// Checks src/lib/rich-text.ts: harmful input comes out harmless, formatting survives.
// Run: npx tsx scripts/check-rich-text.ts
import { renderRichText } from '../src/lib/rich-text';

let failed = 0;
function check(name: string, input: string, mustNot: RegExp[], must: RegExp[] = []) {
  const out = renderRichText(input);
  const bad = mustNot.filter((r) => r.test(out));
  const missing = must.filter((r) => !r.test(out));
  if (bad.length || missing.length) {
    failed++;
    console.log(`FAIL ${name}\n  out: ${out}\n  bad: ${bad}\n  missing: ${missing}`);
  } else console.log(`ok   ${name}`);
}

check('script tag', '<p>hi</p><script>alert(1)</script>', [/script/i, /alert/], [/<p>hi<\/p>/]);
check('img onerror', '<img src=x onerror="alert(1)"><p>x</p>', [/img/i, /onerror/i]);
check('javascript link', '<a href="javascript:alert(1)">x</a>', [/javascript:/i]);
check('data link', '<a href="data:text/html;base64,AAA">x</a>', [/data:/i]);
check('style + iframe', '<style>body{}</style><iframe src="https://evil"></iframe><p>ok</p>', [/style/i, /iframe/i, /evil/]);
check('event attr on p', '<p onclick="x()" style="color:red">t</p>', [/onclick/i, /style=/i], [/<p>t<\/p>/]);
check('svg', '<svg onload="alert(1)"><circle/></svg>', [/svg/i, /onload/i]);
check('safe link', '<p><a href="https://x.org">x</a></p>', [], [/href="https:\/\/x.org"/, /rel="noopener noreferrer nofollow"/, /target="_blank"/]);
check('h1 to h2', '<h1>Title</h1>', [/<h1/], [/<h2>Title<\/h2>/]);
check('empty paragraphs dropped', '<p></p><p><br></p><p>x</p>', [/<p><\/p>/, /<p><br \/><\/p>/], [/<p>x<\/p>/]);
check('plain text escapes', 'Hello <b>not html?\n', [], []);
check('plain text headings and lists', 'The problem\nToday nothing works.\n\nWhat we would build\n- one\n- two\n\nWhat to decide\n1. first\n2. second', [], [/<h3>The problem<\/h3>/, /<ul><li>one<\/li><li>two<\/li><\/ul>/, /<ol><li>first<\/li><li>second<\/li><\/ol>/]);
check('plain text with tag-like content is escaped', 'Use x < y and a > b please', [/<y/], [/&lt; y/]);
check('sentence is not a heading', 'This is a sentence.\nNext line.', [/<h3>/]);
check('empty', '', [], []);

if (failed) { console.log(`${failed} check(s) failed`); process.exit(1); }
console.log('all checks passed');
