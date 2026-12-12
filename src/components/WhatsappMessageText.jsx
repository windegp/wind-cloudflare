"use client";

// React is imported by name: the page bundles with the automatic JSX
// runtime, but the test runner compiles JSX with the classic one.
import React, { Fragment } from "react";
import { splitWhatsappLines } from "@/lib/whatsappTextFormat";

// Renders a stored WhatsApp text the way WhatsApp shows it: a line wrapped
// in single asterisks is bold and loses the asterisks, every other line is
// shown exactly as stored, and the line breaks are kept (the bubble uses
// white-space: pre-line). Elements only, never HTML strings, so nothing in
// a customer's message can inject markup.
export default function WhatsappMessageText({ text, fallback = "" }) {
  const lines = splitWhatsappLines(text || fallback);
  return (
    <>
      {lines.map((line, index) => (
        <Fragment key={index}>
          {index > 0 ? "\n" : null}
          {line.bold ? <strong>{line.text}</strong> : line.text}
        </Fragment>
      ))}
    </>
  );
}
