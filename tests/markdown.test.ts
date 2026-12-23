import {describe, expect, it} from 'vitest';
import {renderMarkdown,renderProse} from '../src/lib/markdown';

describe('chat Markdown', () => {
 it('formats naming options with LaTeX arrows, Unicode spaces and nested bullets', () => {
  const html=renderMarkdown('**Option 1 (Close phonetic echoes of the originals):**\n\n- **Serva** $\\rightarrow$ **Šerva** (pronounced *Sher-va*) or **Sėrvis**\n\n* **Option 2 (Harsh, aristocratic, and ancient Prussian/Lithuanian):**\n  - **Serva** $\\rightarrow$ **Žvorūna** or **Skirva**');
  expect(html).toContain('<strong>Serva</strong> → <strong>Šerva</strong>');
  expect(html).toContain('<em>Sher-va</em>');
  expect(html.match(/<ul>/g)).toHaveLength(3);
  expect(html).not.toMatch(/\*\*|\\rightarrow|\$/);
 });
 it('keeps arrow syntax literal in code and leaves ordinary dollars alone', () => {
  expect(renderMarkdown('`$\\rightarrow$`\n\n```\n$\\rightarrow$\n```')).toContain('<code>$\\rightarrow$</code>');
  expect(renderMarkdown('```\n$\\rightarrow$\n```')).toContain('$\\rightarrow$');
  expect(renderMarkdown('Costs $5 or $10.')).toContain('Costs $5 or $10.');
  expect(renderMarkdown('\\(\\rightarrow\\)')).toContain('→');
 });
 it('separates headings from adjacent body text and formats screenshot examples', () => {
  const html=renderMarkdown('## Option A: The Old Wharf\n* **A Hidden Cargo:** Nell finds a **sealed crate**.\n* **The Unexpected Twist:** An *exact duplicate*.\n\n---\n\nWhy **The Ledger** matters.');
  expect(html).toContain('<h2>Option A: The Old Wharf</h2>');
  expect(html).toContain('<ul>');
  expect(html).toContain('<li><strong>A Hidden Cargo:</strong>');
  expect(html).toContain('<strong>sealed crate</strong>');
  expect(html).toContain('<em>exact duplicate</em>');
  expect(html).toContain('<hr>');
  expect(html).not.toContain('**');
 });
 it('supports ordered and nested lists, quotes, code, links and tables', () => {
  const html=renderMarkdown('1. First\n   - Nested\n2. Second\n\n> Quote\n\n`inline`\n\n```ts\nconst n = 1;\n```\n\n[Reference](https://example.com)\n\n| A | B |\n| --- | --- |\n| One | Two |');
  for(const tag of ['<ol>','<ul>','<blockquote>','<code>inline</code>','<pre><code class="language-ts">','<a href="https://example.com">','<table>']) expect(html).toContain(tag);
 });
 it('escapes raw HTML and rejects executable links', () => {
  const html=renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[click](javascript:alert(1))');
  expect(html).not.toMatch(/<script|<img|href="javascript:/);
  expect(html).toContain('&lt;script&gt;');
 });
 it('keeps card previews formatted without nesting links inside card buttons', () => {
  const html=renderMarkdown('**Watch** [reference](https://example.com)', false);
  expect(html).toContain('<strong>Watch</strong>');
  expect(html).toContain('<span>reference</span>');
  expect(html).not.toContain('<a ');
 });
 it('renders each streaming update independently, including completed emphasis', () => {
  expect(renderMarkdown('A **human')).toContain('A **human');
  expect(renderMarkdown('A **sealed crate**.')).toContain('<strong>sealed crate</strong>');
  expect(renderMarkdown('')).toBe('');
 });
});

it('never loads an image named in a reply, because its address could carry story text away',()=>{
 for(const interactive of [true,false])for(const text of ['![the <tower>](https://example.com/x.png?d=secret)','![the <tower>][1]\n\n[1]: https://example.com/x.png?d=secret','[![the <tower>](//example.com/x.png?d=secret)](https://example.com)']){
  const html=renderMarkdown(text,interactive);
  expect(html).not.toContain('<img');expect(html).not.toContain('secret');
  expect(html).toContain('[Image: the &lt;tower&gt;]');
 }
});

describe('scene prose', () => {
 it('shows italics and bold without their markers', () => {
  expect(renderProse('*Metal rolls to water, Petra,* her father said. *Give it a hammock.*')).toBe('<em>Metal rolls to water, Petra,</em> her father said. <em>Give it a hammock.</em>');
  expect(renderProse('_Low water_ and **never** again')).toBe('<em>Low water</em> and <strong>never</strong> again');
  expect(renderProse('*One line\nand the next*')).toBe('<em>One line\nand the next</em>');
 });
 it('leaves everything else exactly as the author wrote it', () => {
  for(const text of ['1984. It rained.','# 9 Harbour Row','- No, wait.','    Indented line','First line\nsecond line','* * *','***','5 * 3 * 2','snake_case_name','An unclosed *thought','[Reference](https://example.com)','![x](https://example.com/a.png)','`code` costs $5'])expect(renderProse(text)).toBe(text);
 });
 it('never lets prose become page code', () => {
  expect(renderProse('<script>alert(1)</script> *<b>hi</b>* &amp;')).toBe('&lt;script&gt;alert(1)&lt;/script&gt; <em>&lt;b&gt;hi&lt;/b&gt;</em> &amp;amp;');
 });
});
