export function SkipLink({ target = 'editor-main' }: { target?: string }) {
  return (
    <a
      className="skip-link"
      href={`#${target}`}
      onClick={(event) => {
        const element = document.getElementById(target);
        if (element === null) return;
        event.preventDefault();
        element.focus();
        element.scrollIntoView({ block: 'start' });
      }}
    >
      Skip to editor
    </a>
  );
}
