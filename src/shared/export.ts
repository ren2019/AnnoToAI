import { marker, numbered, type Annotation } from './annotations.ts';
import { alignmentText, relationText } from './relation.ts';
import type { Draft } from './drafts';
import type { Environment } from './env';
import { t } from './i18n.ts';

export const schema = 'annotoai/1';
export type Page = { title: string; url: string; capturedAt: string };
export type PageExport = ReturnType<typeof pageExport>;

export function pageExport(page: Page, env: Environment, annotations: Annotation[], image = 'shot.png') {
  return { page, env, items: numbered(annotations).map(item => {
    const { n, type, note } = item;
    return type === 'pair'
      ? { n, type, note, a: item.a, b: item.b, relation: item.relation }
      : { n, type, note, point: item.at, target: item.target };
  }), image };
}

function oneLine(value: string) {
  return value.replace(/\r?\n/g, ' ');
}

function escapeCommentBlockStart(line: string) {
  return line.replace(/^([ \t]*(?:[0-9]{1,9})?)([-`~#>*_+=\[<|.)\\])/, '$1\\$2');
}

export function itemLines(data: PageExport) {
  return data.items.flatMap(item => {
    const comment = (item.note || t('noComment')).split(/\r\n?|\n/);
    const title = comment.map((line, index) => {
      const prefix = index === 0 ? (item.n === null ? '-' : marker(item.n)) + ' ' : '   ';
      return prefix + escapeCommentBlockStart(line) + (index < comment.length - 1 ? '  ' : '');
    });
    if (item.type === 'pair') {
      const descriptions = [relationText(item.relation), ...alignmentText(item.relation)];
      if (item.relation.contains) descriptions.push(t('contains'));
      return [
        ...title,
        `   A: ${item.a.selector} (${oneLine(item.a.text || item.a.path)})`,
        `   B: ${item.b.selector} (${oneLine(item.b.text || item.b.path)})`,
        `   ${t('relationship')}: ${descriptions.join(' · ')}`,
        ...(item.relation.stale ? [`   ${t('stale')}: true`] : []),
        '',
      ];
    }
    return [
      ...title,
      ...(item.target ? [
        `   ${t('element')}: ${oneLine(item.target.path)}`,
        `   ${t('selector')}: \`${item.target.selector.replaceAll('`', '\`')}\``,
        `   ${t('elementText')}: ${JSON.stringify(item.target.text)}`,
      ] : []),
      '',
    ];
  });
}

export function markdown(data: PageExport) {
  const { page, env } = data;
  return [
    `# ${t('editRequest')}`, '',
    `**${t('page')}:** ${oneLine(page.title)}`, `**${t('url')}:** ${page.url}`, `**${t('captured')}:** ${page.capturedAt}`,
    `**${t('viewport')}:** ${t('viewDetails', env.viewport.width, env.viewport.height, env.scrollY, env.mode)}`,
    '', '---', '', ...itemLines(data), '---', '', `*${t('generatedBy')}*`, '',
  ].join('\n');
}

export function json(data: PageExport) {
  return JSON.stringify({ schema, ...data }, null, 2) + '\n';
}

export function pagesMarkdown(pages: PageExport[]) {
  return [
    `# ${t('changeRequests', pages.length)}`, '',
    ...pages.flatMap((data, index) => [
      `## ${index + 1}. ${oneLine(data.page.title)}`,
      `**${t('url')}:** ${data.page.url}`,
      `**${t('captured')}:** ${data.page.capturedAt}`,
      `**${t('screenshot')}:** ${data.image}`,
      ...(data.env.mode === 'viewport' ? [`**${t('mode')}:** viewport`] : []),
      '', ...itemLines(data),
    ]),
  ].join('\n');
}

export function draftsMarkdown(drafts: Draft[]) {
  return [
    `# ${drafts.length === 1 ? t('editRequest') : t('changeRequests', drafts.length)}`, '',
    ...drafts.flatMap((draft, index) => [
      drafts.length === 1 ? `**${t('page')}:** ${oneLine(draft.title)}` : `## ${index + 1}. ${oneLine(draft.title)}`,
      `**${t('url')}:** ${draft.url}`, '',
      ...itemLines(pageExport({ title: draft.title, url: draft.url, capturedAt: draft.updatedAt }, draft.env, draft.items)),
    ]),
  ].join('\n');
}

export function shotFilename(index: number, url: string) {
  const location = new URL(url);
  const stem = location.pathname.split('/').filter(Boolean).at(-1) || location.hostname;
  const slug = stem.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
  return `shot-${String(index + 1).padStart(2, '0')}-${slug || 'page'}.png`;
}

export function pagesJson(pages: PageExport[]) {
  return JSON.stringify({ schema, env: pages[0]?.env, pages }, null, 2) + '\n';
}
