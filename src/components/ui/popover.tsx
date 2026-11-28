"use client";

import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";

import { cn } from "@/lib/utils";

const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';

/**
 * The one popup surface: the select panel, the person picker and the "More"
 * menu all share it. The open transition is a CSS transition from
 * `@starting-style`, gated on `motion-safe`, because `globals.css` defines no
 * keyframes and shadcn's `animate-in` classes would do nothing (G14).
 */
const popupSurface =
  "bg-popover text-popover-foreground z-50 rounded-lg border shadow-lg outline-none motion-safe:transition-[opacity,scale] motion-safe:duration-150 motion-safe:ease-out motion-safe:starting:scale-96 motion-safe:starting:opacity-0";

/**
 * Where a popup opened from `triggerRef` must portal so it stays inside an
 * enclosing Radix Dialog's layer (G9).
 *
 * A panel portalled to `body` is outside the modal. An open Select marks
 * everything except its panel and that panel's ancestors `aria-hidden`
 * (`hideOthers`), so from `body` it hides the dialog it was opened from.
 * Portalled into the dialog's own content node, the dialog is an ancestor and
 * stays exposed. Read on open, in the callback, because the trigger is not
 * mounted at render.
 */
function useDialogContainer<T extends HTMLElement>() {
  const triggerRef = React.useRef<T>(null);
  const [container, setContainer] = React.useState<HTMLElement | undefined>();
  const locate = React.useCallback(() => {
    setContainer(
      triggerRef.current?.closest<HTMLElement>(DIALOG_SELECTOR) ?? undefined,
    );
  }, []);
  return { triggerRef, container, locate };
}

/**
 * While a popup is open, Escape closes it and nothing else (G9).
 *
 * The Combobox's inline picker is not a Radix layer, so the dialog's
 * document-capture Escape listener would close the dialog before the picker
 * saw the key. A window-capture listener runs ahead of every document
 * listener; marking the event handled makes the Radix layers skip their
 * dismiss, and the popup closes through its controlled state.
 */
function useEscapeClosesFirst(open: boolean, close: () => void) {
  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, close]);
}

const Popover = PopoverPrimitive.Root;
const PopoverTrigger = PopoverPrimitive.Trigger;
const PopoverAnchor = PopoverPrimitive.Anchor;

function PopoverContent({
  className,
  align = "start",
  sideOffset = 4,
  container,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & {
  container?: HTMLElement;
}) {
  return (
    <PopoverPrimitive.Portal container={container}>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          popupSurface,
          "origin-(--radix-popover-content-transform-origin)",
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

export {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
  popupSurface,
  useDialogContainer,
  useEscapeClosesFirst,
};
