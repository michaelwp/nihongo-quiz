import { useRef, useState } from "react";
import DrawingCanvas, { type DrawingCanvasHandle } from "./DrawingCanvas";
import { cropToInk } from "../lib/preprocess";
import { KANA_SCRIPT } from "../lib/scripts";

type Status = "idle" | "recognizing";

interface RecognizeResponse {
  character?: string;
  error?: string;
}

function HandwritingPractice() {
  const canvasRef = useRef<DrawingCanvasHandle>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const handleClear = () => {
    canvasRef.current?.clear();
    setResult(null);
    setPreview(null);
    setError(null);
  };

  const handleRecognize = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (canvas.isEmpty()) {
      setError("Draw a character first.");
      return;
    }

    const canvasEl = document.querySelector<HTMLCanvasElement>(".draw-canvas");
    const cropped = canvasEl ? cropToInk(canvasEl) : null;
    if (!cropped) {
      setError("Draw a character first.");
      return;
    }

    setError(null);
    setResult(null);
    setPreview(cropped);
    setStatus("recognizing");

    try {
      const res = await fetch("/api/recognize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: cropped, hint: KANA_SCRIPT.hint }),
      });
      const data: RecognizeResponse = await res.json();

      if (!res.ok) {
        setError(data.error ?? "Recognition failed. Try again.");
      } else if (!data.character || data.character === "?") {
        setError("Couldn't make that out — try writing it larger and clearer.");
      } else {
        setResult(data.character);
      }
    } catch (err) {
      console.error(err);
      setError("Couldn't reach the recognizer. Is the dev server running?");
    } finally {
      setStatus("idle");
    }
  };

  return (
    <>
      <header className="app-header">
        <h1>{KANA_SCRIPT.heading}</h1>
        <p>{KANA_SCRIPT.subheading}</p>
      </header>

      <DrawingCanvas ref={canvasRef} />

      <div className="controls">
        <button className="btn btn-secondary" onClick={handleClear}>
          Clear
        </button>
        <button
          className="btn btn-primary"
          onClick={handleRecognize}
          disabled={status === "recognizing"}
        >
          {status === "recognizing" ? "Reading…" : "Recognize"}
        </button>
      </div>

      {error && <p className="message message-error">{error}</p>}

      {result && (
        <div className="result">
          <div className="result-letter">{result}</div>
        </div>
      )}

      {preview && (
        <details className="preview">
          <summary>What the recognizer saw</summary>
          <img src={preview} alt="Cropped handwriting sample" />
        </details>
      )}
    </>
  );
}

export default HandwritingPractice;
