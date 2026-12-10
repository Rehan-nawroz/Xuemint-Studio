// From Uiverse.io by dexter-st - https://uiverse.io/dexter-st/young-newt-20
// MIT License, Copyright (c) dexter-st

const LETTERS = ['C', 'h', 'a', 't'];
const WORKING_LETTERS = ['C', 'h', 'a', 't', 't', 'i', 'n', 'g'];

function Letters({ letters }: { letters: string[] }) {
  return (
    <>
      {letters.map((letter, index) => (
        <span key={index} className="gen-btn__letter">
          {letter}
        </span>
      ))}
    </>
  );
}

export function GenerateButton({
  pressed = false,
  onClick,
}: {
  pressed?: boolean;
  onClick?: () => void;
}) {
  return (
    <div className="gen-btn-wrap">
      <button
        type="button"
        className="gen-btn"
        aria-label="Chat"
        aria-pressed={pressed}
        onClick={onClick}
      >
        <svg
          className="gen-btn__icon"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09ZM18.259 8.715 18 9.75l-.259-1.035a3.375 3.375 0 0 0-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 0 0 2.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 0 0 2.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 0 0-2.456 2.456ZM16.894 20.567 16.5 21.75l-.394-1.183a2.25 2.25 0 0 0-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 0 0 1.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 0 0 1.423 1.423l1.183.394-1.183.394a2.25 2.25 0 0 0-1.423 1.423Z"
          />
        </svg>

        <span className="gen-btn__text">
          <span className="gen-btn__label gen-btn__label--idle">
            <Letters letters={LETTERS} />
          </span>
          <span className="gen-btn__label gen-btn__label--busy" aria-hidden="true">
            <Letters letters={WORKING_LETTERS} />
          </span>
        </span>
      </button>
    </div>
  );
}
