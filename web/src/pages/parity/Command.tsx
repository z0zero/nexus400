import { CopyButton } from '@/ui/CopyButton'
import styles from './Parity.module.css'

/** A command as it is typed. Long lines wrap, because nobody can scroll sideways on paper. */
export function Command({ text }: { text: string }) {
  return (
    <div className={styles.command}>
      <pre>
        <code>{text}</code>
      </pre>
      <CopyButton value={text} />
    </div>
  )
}
