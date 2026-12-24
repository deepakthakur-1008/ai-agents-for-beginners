/** What WhatsApp shows customers when they tap the shop's name. */
export interface Profile { about?: string; description?: string; address?: string; email?: string; websites?: string[]; vertical?: string; photo?: string | null }

export const BUSINESS_KINDS: [string, string][] = [
  ['RETAIL', 'Shop'], ['APPAREL', 'Clothing'], ['BEAUTY', 'Beauty and spa'], ['GROCERY', 'Grocery'], ['RESTAURANT', 'Restaurant or café'], ['HEALTH', 'Health'], ['EDU', 'Education'], ['PROF_SERVICES', 'Professional services'],
  ['HOTEL', 'Hotel'], ['TRAVEL', 'Travel'], ['EVENT_PLAN', 'Events'], ['ENTERTAIN', 'Entertainment'], ['AUTO', 'Cars and vehicles'], ['FINANCE', 'Finance'], ['NONPROFIT', 'Charity'], ['GOVT', 'Public service'], ['OTHER', 'Something else'],
];
