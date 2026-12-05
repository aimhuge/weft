"use client";

import Image from "next/image";
import { useState } from "react";
import "./workspace-demo.css";

const examples = {
  Write: {
    prompt: "I was juggling six CLIs. Help me turn that into a launch post.",
    reply: "I made a draft editor and marked the opening. Try the edit, then save the editor as a mini app.",
  },
  Research: {
    prompt: "Which telescope took the photo of the Pillars of Creation?",
    reply: "I traced the original photo back to Hubble. You can also add Webb’s view to the same page.",
  },
  Build: {
    prompt: "Make me a shot list for filming a two-minute product tour.",
    reply: "Here’s a working checklist. Tick a shot as you film and it will keep count.",
  },
};

type Example = keyof typeof examples;
const opening = "Keeping track of my work was hard.";
const suggested = "I had six CLIs open and couldn’t tell which one needed me.";
const shots = ["Open on the board", "Show a card making an editor", "Reopen the saved editor"];
const observations = [
  {
    src: "/brand/research/hubble.webp", height: 626, label: "Hubble · visible light · 2015",
    alt: "Hubble’s visible-light view of three dark dust pillars edged in gold against blue gas",
    credit: "NASA, ESA/Hubble and the Hubble Heritage Team",
    href: "https://esahubble.org/images/heic1501a/",
  },
  {
    src: "/brand/research/webb.webp", height: 600, label: "Webb · near-infrared · 2022",
    alt: "Webb’s near-infrared view of the same pillars, dotted with bright stars and red tips",
    credit: "NASA, ESA, CSA, STScI; J. DePasquale, A. Koekemoer, A. Pagan (STScI).",
    href: "https://esawebb.org/images/weic2216a/",
  },
];

function ResearchPage() {
  const [compared, setCompared] = useState(false);
  return (
    <>
      <span className="wz-workspace-label">Research notes</span>
      <h2>The Pillars of Creation</h2>
      <p>Hubble took the original photo in 1995. Its 2015 view traces the bright edges of three columns of gas and dust.</p>
      <div className="wz-observations" aria-live="polite">
        {observations.slice(0, compared ? 2 : 1).map((observation) => (
          <figure key={observation.src}>
            <Image src={observation.src} alt={observation.alt} width={600} height={observation.height}
              sizes="(max-width: 525px) 80vw, 300px" />
            <figcaption>
              <strong>{observation.label}</strong>
              <a href={observation.href}>{observation.credit}</a>
            </figcaption>
          </figure>
        ))}
      </div>
      <a className="wz-observation-license" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>
      {compared ? (
        <p>Webb’s near-infrared view reveals young stars forming inside the columns.</p>
      ) : (
        <div className="wz-workspace-tools">
          <button type="button" className="wz-workspace-action" onClick={() => setCompared(true)}>Compare with Webb</button>
        </div>
      )}
    </>
  );
}

function ShotList() {
  const [finished, setFinished] = useState<string[]>([]);
  return (
    <>
      <span className="wz-workspace-label">Working prototype</span>
      <h2>Product tour shot list</h2>
      <ul className="wz-workspace-list">
        {shots.map((shot) => (
          <li key={shot}>
            <label>
              <input type="checkbox" checked={finished.includes(shot)} onChange={(event) => {
                const checked = event.target.checked;
                setFinished((previous) => checked ? [...previous, shot] : previous.filter((item) => item !== shot));
              }} />
              <span>{shot}</span>
            </label>
          </li>
        ))}
      </ul>
      <p role="status">{finished.length} of {shots.length} shots filmed</p>
    </>
  );
}

export default function WorkspaceDemo() {
  const [example, setExample] = useState<Example>("Write");
  const [draft, setDraft] = useState(opening + " I built Weft so I could see every thread on one board.");
  const [saved, setSaved] = useState(false);
  const [editorOpen, setEditorOpen] = useState(true);
  function openEditor() {
    setExample("Write");
    setEditorOpen(true);
  }
  return (
    <section className="wz-workspace" id="workspace-demo" aria-label="Interactive Weft examples">
      <div className="wz-workspace-bar">
        <strong>Try a card</strong>
        <div className="wz-workspace-switch" role="group" aria-label="Choose an example">
          {(Object.keys(examples) as Example[]).map((name) =>
            <button type="button" key={name} aria-pressed={example === name} onClick={() => setExample(name)}>{name}</button>
          )}
        </div>
      </div>
      <div className="wz-workspace-split">
        <div className="wz-workspace-thread">
          <span className="wz-workspace-label">Thread</span>
          <p className="wz-workspace-request">{examples[example].prompt}</p>
          <p className="wz-workspace-reply">{examples[example].reply}</p>
          {saved && (example !== "Write" || !editorOpen) && (
            <button type="button" className="wz-workspace-link" onClick={openEditor}>Open saved editor</button>
          )}
        </div>
        <div className="wz-workspace-paper">
          <div hidden={example !== "Write"}>
            {editorOpen ? (
              <>
                <span className="wz-workspace-label">Draft editor</span>
                <h2>Launch post</h2>
                <textarea rows={3} aria-label="Launch post draft" value={draft} onChange={(event) => setDraft(event.target.value)} />
                {draft.includes(opening) && (
                  <div className="wz-workspace-note">
                    <p>Lead with the six open terminals. It gives the reader a scene.</p>
                    <button type="button" className="wz-workspace-action" onClick={() => setDraft(draft.replace(opening, suggested))}>Apply suggestion</button>
                  </div>
                )}
                <div className="wz-workspace-tools">
                  <button type="button" className="wz-workspace-action" onClick={() => { setSaved(true); setEditorOpen(false); }}>
                    {saved ? "Close editor" : "Save as mini app"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="wz-workspace-label">Mini apps</span>
                <h2>Draft editor saved</h2>
                <p>Your edited draft is ready to reopen in this demo.</p>
              </>
            )}
          </div>
          <div hidden={example !== "Research"}><ResearchPage /></div>
          <div hidden={example !== "Build"}><ShotList /></div>
        </div>
      </div>
    </section>
  );
}
