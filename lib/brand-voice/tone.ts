// Zod-free so the questionnaire can import it without shipping zod to the browser.
export type ToneSliders = {
  formal_casual: number;
  playful_serious: number;
  concise_detailed: number;
  bold_reassuring: number;
};

export const TONE_SLIDERS: { key: keyof ToneSliders; left: string; right: string }[] = [
  { key: "formal_casual", left: "Formal", right: "Casual" },
  { key: "playful_serious", left: "Playful", right: "Serious" },
  { key: "concise_detailed", left: "Concise", right: "Detailed" },
  { key: "bold_reassuring", left: "Bold", right: "Reassuring" },
];
