import { formatMoney } from "../../lib/money";

/** A gift's name (linked when it has a URL), price and description, as both the
 * owner's and a viewer's rows show them. */
export function GiftInfo({ name, description, url, price }: { name: string; description: string | null; url: string | null; price: string | null }) {
  const priceText = formatMoney(price);
  return (
    <div className="min-w-0 md:flex-1">
      <div className="flex items-baseline justify-between gap-3">
        {url ? (
          <a href={url} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-600 hover:underline break-words">
            {name}
          </a>
        ) : (
          <p className="font-semibold text-gray-900 break-words">{name}</p>
        )}
        {priceText && <span className="hidden md:inline text-sm text-gray-500 shrink-0">{priceText}</span>}
      </div>
      {description && <p className="text-sm text-gray-500 break-words">{description}</p>}
    </div>
  );
}

/** Said in the same words to the owner who set it and to every viewer, claimed
 * or not — and never with "get", which on the claim button means *buy*. */
export const MULTIPLE_GIFT_LINE = "More than one person can give this";

export function MultipleGiftLine() {
  return <p className="text-xs text-blue-700 mt-0.5">{MULTIPLE_GIFT_LINE}</p>;
}
