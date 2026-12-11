import styles from './ItemRecord.module.css';

/**
 * A proposal's formatted description (IM-14): headings, lists, links and pictures, styled the
 * same wherever it shows. Used by the proposal page and the proposal side panel.
 * `html` must come from proposalDescriptionHtml in src/lib/rich-text.ts, which cleans it
 * through an allow-list; nothing else may be passed in.
 */
export default function ProposalDescription({ html }: { html: string }) {
  return <div className={`${styles.desc} ${styles.rich}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
