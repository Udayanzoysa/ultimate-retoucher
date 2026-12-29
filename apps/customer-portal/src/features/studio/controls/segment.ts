type Option<T> = { value: T; disabled?: boolean; describedBy?: string };

/**
 * A segment's button attributes. An option that is not allowed stays reachable with the keyboard, so its reason can be
 * heard: it is only marked disabled. The whole control being off disables the button.
 */
export function segmentAttributes(option: Omit<Option<unknown>, "value">, controlOff: boolean) {
  return { disabled: controlOff, "aria-disabled": option.disabled || undefined, "aria-describedby": option.describedBy };
}

export function pressSegment<T>(option: Option<T>, chosen: T | null, choose: (value: T) => void): void {
  if (!option.disabled && option.value !== chosen) choose(option.value);
}
