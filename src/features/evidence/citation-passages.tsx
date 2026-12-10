"use client";

import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

type Passage = { start: number; end: number };
type Navigation = {
  registerAnswer: (paragraph: HTMLParagraphElement | null) => void;
  trigger: HTMLButtonElement | null;
  locate: (passage: Passage, trigger: HTMLButtonElement) => void;
  returnToCitation: () => void;
};

const CitationNavigation = createContext<Navigation | null>(null);

export function CitationPassageNavigation({ children }: { children: ReactNode }) {
  const answer = useRef<HTMLParagraphElement>(null);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);

  function registerAnswer(paragraph: HTMLParagraphElement | null) {
    answer.current = paragraph;
  }

  function locate({ start, end }: Passage, button: HTMLButtonElement) {
    const paragraph = answer.current;
    if (!paragraph || !(paragraph.firstChild instanceof Text)) return;
    const text = paragraph.firstChild;
    if (end > text.length) return;

    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, end);
    paragraph.focus({ preventScroll: true });
    selection.removeAllRanges();
    selection.addRange(range);
    const firstLine = range.getClientRects()[0];
    if (firstLine) window.scrollBy(0, firstLine.top - window.innerHeight / 3);
    setTrigger(button);
  }

  function returnToCitation() {
    if (!trigger) return;
    window.getSelection()?.removeAllRanges();
    trigger.focus({ preventScroll: true });
    trigger.scrollIntoView({ block: "center" });
    setTrigger(null);
  }

  return (
    <CitationNavigation.Provider value={{ registerAnswer, trigger, locate, returnToCitation }}>
      {children}
    </CitationNavigation.Provider>
  );
}

export function CitationAnswerText({ text, label, returnLabel }: { text: string; label: string; returnLabel: string }) {
  const navigation = useContext(CitationNavigation);
  return (
    <section aria-labelledby="answer-text-heading" className="flex flex-col gap-2">
      <h2 id="answer-text-heading" className="font-semibold">{label}</h2>
      <p ref={(paragraph) => {
        navigation?.registerAnswer(paragraph);
        // HTML parsing can normalize line endings before hydration.
        if (paragraph && paragraph.textContent !== text) paragraph.textContent = text;
      }}
        tabIndex={navigation ? -1 : undefined}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !navigation?.trigger) return;
          event.preventDefault();
          navigation.returnToCitation();
        }}
        className="order-last wrap-anywhere whitespace-pre-wrap rounded-lg border bg-background p-3 text-sm leading-6 focus:outline-2 focus:outline-ring"
      >{text}</p>
      {navigation?.trigger ? (
        <Button type="button" variant="outline" size="sm" className="sticky top-20 z-10 self-start"
          aria-keyshortcuts="Escape" onClick={navigation.returnToCitation}>
          {returnLabel}
        </Button>
      ) : null}
    </section>
  );
}

export function LocateCitationPassage({ passage, label }: { passage: Passage; label: string }) {
  const navigation = useContext(CitationNavigation);
  return (
    <Button type="button" variant="outline" size="sm"
      onClick={(event) => navigation?.locate(passage, event.currentTarget)}>
      {label}
    </Button>
  );
}
