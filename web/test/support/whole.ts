/** Finds the innermost element whose whole text matches, even when a number inside has its own element. */
export const whole =
  (expected: string | RegExp) =>
  (_: string, element: Element | null): boolean => {
    const matches = (node: Element | null) => typeof expected === 'string' ? node?.textContent === expected : expected.test(node?.textContent ?? '')
    return matches(element) && ![...(element?.children ?? [])].some(matches)
  }
