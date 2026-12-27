/** Where the spending of a category is listed; a null id gathers what has none. */
export const categoryPath = (id: string | null) => `/categoria/${id ?? 'sin-categoria'}`;
