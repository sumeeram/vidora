const questions = [
  {
    q: "Is Vidora free?",
    a: "Yes. There is no account and no subscription.",
  },
  {
    q: "Where do my files go?",
    a: "To a Vidora folder in your Videos library. You can pick another folder in Settings.",
  },
  {
    q: "Why does Windows show a warning when I install it?",
    a: "The installer is not code-signed yet, so SmartScreen does not recognise it. Choose More info, then Run anyway.",
  },
  {
    q: "A download stopped working. What can I do?",
    a: "YouTube changes often. Open Settings and choose Update engine, then retry the download.",
  },
  {
    q: "What am I allowed to download?",
    a: "Only media you own or have permission to save. You are responsible for following YouTube’s terms and copyright law.",
  },
];

export function Faq() {
  return (
    <section
      id="faq"
      className="mx-auto grid max-w-6xl gap-8 px-5 py-20 sm:px-6 md:py-28 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
    >
      <h2 className="font-display text-3xl tracking-tight sm:text-4xl">Questions</h2>
      <div className="glass divide-y divide-base-content/12 rounded-box">
        {questions.map((item) => (
          <details key={item.q} className="px-5">
            <summary className="cursor-pointer py-4 font-semibold">{item.q}</summary>
            <p className="pb-5 leading-relaxed text-base-content/70">{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
