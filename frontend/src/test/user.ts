import userEvent from '@testing-library/user-event';

/** Replaces the content of a field in one step. `userEvent.type` sends a key per character,
 *  which is slow in large MUI trees and adds nothing when the typing itself is not tested. */
export const enter = async (field: HTMLElement, text: string): Promise<void> => {
  await userEvent.clear(field);
  await userEvent.click(field);
  await userEvent.paste(text);
};
