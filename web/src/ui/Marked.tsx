/** Text of the repository: a few words marked with stars, and names between backticks. Nothing else of Markdown occurs in it. */
export function Marked({ text }: { text: string }) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, index) =>
    part.startsWith('**') ? (
      <strong key={index}>{part.slice(2, -2)}</strong>
    ) : part.startsWith('`') ? (
      <code key={index} className="mono">
        {part.slice(1, -1)}
      </code>
    ) : (
      part
    ),
  )
}
