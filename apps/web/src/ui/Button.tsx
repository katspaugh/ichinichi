import type { ComponentProps } from "react";
import styles from "./Button.module.css";

export function Button({
  variant = "ghost",
  className,
  ...props
}: ComponentProps<"button"> & { readonly variant?: "primary" | "ghost" }) {
  return (
    <button
      type="button"
      className={[styles.button, styles[variant], className].filter(Boolean).join(" ")}
      {...props}
    />
  );
}
