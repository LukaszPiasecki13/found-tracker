import { useParams } from 'react-router-dom';

/**
 * Portfolio name from the `:slug` route param. React Router already decodes params;
 * decoding again breaks names with `%` (`URIError`) or turns `%20` into a space.
 */
export const usePocketNameParam = (): string => {
  const { slug } = useParams<{ slug: string }>();
  return slug ?? '';
};
