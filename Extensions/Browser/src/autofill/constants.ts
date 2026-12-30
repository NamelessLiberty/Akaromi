// Bitwarden-grade autofill field detection lexicons & constants
// Derived from bitwarden/clients apps/browser/src/autofill/services/autofill-constants.ts

export const IGNORED_INPUT_TYPES = new Set([
  "hidden",
  "submit",
  "reset",
  "button",
  "image",
  "file",
  "search",
  "url",
  "date",
  "time",
  "datetime",
  "datetime-local",
  "week",
  "color",
  "range",
])

export const EXCLUDED_LOGIN_TYPES = new Set([
  "hidden",
  "file",
  "button",
  "image",
  "reset",
  "search",
])

export const EXCLUDED_AUTOFILL_TYPES = new Set([
  "radio",
  "checkbox",
  ...EXCLUDED_LOGIN_TYPES,
])

export const USERNAME_FIELD_TYPES = new Set(["text", "email", "number", "tel"])
export const TOTP_FIELD_TYPES = new Set(["text", "number", "tel"])

export const FIELD_IGNORE_LIST = ["captcha", "findanything", "forgot"] as const
export const SEARCH_FIELD_NAMES = ["search", "query", "find", "go"] as const

export const EMAIL_FIELD_NAMES = [
  "email",
  "email address",
  "e-mail",
  "e-mail address",
  "email adresse",
  "e-mail adresse",
] as const

export const UNAMBIGUOUS_USERNAME_FIELD_NAMES = [
  "username",
  "user name",
  "userid",
  "user id",
  "customer id",
  "login id",
  "benutzername",
  "benutzer name",
  "benutzerid",
  "benutzer id",
  ...EMAIL_FIELD_NAMES,
] as const

export const AMBIGUOUS_USERNAME_FIELD_NAMES = ["login"] as const
export const USERNAME_FIELD_NAMES = [
  ...UNAMBIGUOUS_USERNAME_FIELD_NAMES,
  ...AMBIGUOUS_USERNAME_FIELD_NAMES,
] as const

export const NEW_EMAIL_FIELD_KEYWORDS = [
  "new-email",
  "newemail",
  "new email",
  "neue e-mail",
] as const

export const PASSWORD_FIELD_NAME_TOKENS = ["password", "passwd"] as const

export const ACCOUNT_CREATION_KEYWORDS = [
  "register",
  "registration",
  "create password",
  "create a password",
  "create an account",
  "create account password",
  "create user password",
  "confirm password",
  "confirm account password",
  "confirm user password",
  "new user",
  "new email",
  "new e-mail",
  "new password",
  "new-password",
  "neuer benutzer",
  "neues passwort",
  "neue e-mail",
  "pwdcheck",
] as const

export const UPDATE_PASSWORD_KEYWORDS = [
  "update password",
  "change password",
  "current password",
  "kennwort ändern",
] as const

export const REGISTRATION_FORM_KEYWORDS = [
  "register",
  "signup",
  "sign-up",
  "join",
  "create",
] as const

export const RECOVERY_CODE_FIELD_NAMES = ["backup", "recovery"] as const

export const TOTP_FIELD_NAMES = [
  "2facode",
  "approvals_code",
  "mfacode",
  "onetimecode",
  "onetimepassword",
  "otc-code",
  "otp-code",
  "otpcode",
  "second-factor",
  "security_code",
  "security code",
  "totp",
  "totpcode",
  "twofa",
  "twofactor",
  "twofactorcode",
  "verificationcode",
  "verification code",
  "otc-confirmation",
] as const

export const ABBREVIATED_TOTP_FIELD_NAMES = ["otc", "otp", "2fa", "mfa"] as const
export const AMBIGUOUS_TOTP_FIELD_NAMES = ["code", "pin", ...ABBREVIATED_TOTP_FIELD_NAMES] as const

export const PASSWORD_FIELD_EXCLUDE_LIST = [
  "hint",
  "captcha",
  "findanything",
  "forgot",
  ...TOTP_FIELD_NAMES,
] as const

export const STRONG_NON_LOGIN_KEYWORDS = ["newsletter"] as const
export const COMPREHENSIVE_NON_LOGIN_KEYWORDS = [
  "newsletter",
  "mailing list",
  "subscribe",
  "subscription",
  "unsubscribe",
] as const

export const STRONG_LOGIN_HEADING_KEYWORDS = [
  "sign in",
  "signin",
  "log in",
  "login",
  "log on",
  "logon",
] as const

export const SUBMIT_LOGIN_BUTTON_NAMES = [
  "login",
  "signin",
  "submit",
  "continue",
  "next",
  "verify",
] as const

export const SUBMIT_CHANGE_PASSWORD_BUTTON_NAMES = [
  "change",
  "save",
  "savepassword",
  "updatepassword",
  "changepassword",
  "resetpassword",
] as const

export const AUTOFILL_ATTRIBUTES = [
  "id",
  "name",
  "type",
  "placeholder",
  "autocomplete",
  "x-autocompletetype",
  "autocompletetype",
  "aria-label",
  "aria-describedby",
  "aria-hidden",
  "aria-disabled",
  "aria-readonly",
  "title",
  "maxlength",
  "disabled",
  "readonly",
  "data-label",
  "data-stripe",
  "data-recurly",
] as const

export const CREDIT_CARD_AUTOCOMPLETE_TOKENS = [
  "cc-name",
  "cc-given-name",
  "cc-additional-name",
  "cc-family-name",
  "cc-exp",
  "cc-exp-month",
  "cc-exp-year",
  "cc-number",
  "cc-csc",
  "cc-type",
] as const

export const CARD_HOLDER_NAMES = [
  "accountholdername",
  "cc-name",
  "card-name",
  "cardholder-name",
  "cardholder",
  "name",
  "nom",
] as const

export const CARD_HOLDER_SUBSTRING_VALUES = [
  "accountholdername",
  "cc-name",
  "card-name",
  "cardholder-name",
  "cardholder",
  "tbname",
] as const

export const CARD_NUMBER_NAMES = [
  "cc-number",
  "cc-num",
  "card-number",
  "card-num",
  "number",
  "cc",
  "cc-no",
  "card-no",
  "credit-card",
  "numero-carte",
  "carte",
  "carte-credit",
  "num-carte",
  "cb-num",
  "card-pan",
] as const

export const CARD_NUMBER_SUBSTRING_VALUES = [
  "cc-number",
  "cc-num",
  "card-number",
  "card-num",
  "cc-no",
  "card-no",
  "numero-carte",
  "num-carte",
  "cb-num",
] as const

export const CARD_EXP_NAMES = [
  "cc-exp",
  "card-exp",
  "cc-expiration",
  "card-expiration",
  "cc-ex",
  "card-ex",
  "card-expire",
  "card-expiry",
  "validite",
  "expiration",
  "expiry",
  "mm-yy",
  "mm-yyyy",
  "yy-mm",
  "yyyy-mm",
  "expiration-date",
  "payment-card-expiration",
  "payment-cc-date",
] as const

export const CARD_EXP_SUBSTRING_VALUES = [
  "mm-yy",
  "mm-yyyy",
  "yy-mm",
  "yyyy-mm",
  "expiration-date",
  "payment-card-expiration",
] as const

export const CARD_EXP_MONTH_NAMES = [
  "exp-month",
  "cc-exp-month",
  "cc-month",
  "card-month",
  "cc-mo",
  "card-mo",
  "exp-mo",
  "card-exp-mo",
  "cc-exp-mo",
  "card-expiration-month",
  "expiration-month",
  "cc-mm",
  "cc-m",
  "card-mm",
  "card-m",
  "card-exp-mm",
  "cc-exp-mm",
  "exp-mm",
  "exp-m",
  "expire-month",
  "expire-mo",
  "expiry-month",
  "expiry-mo",
  "card-expire-month",
  "card-expire-mo",
  "card-expiry-month",
  "card-expiry-mo",
  "mois-validite",
  "mois-expiration",
  "m-validite",
  "m-expiration",
  "expiry-date-field-month",
  "expiration-date-month",
  "expiration-date-mm",
  "exp-mon",
  "validity-mo",
  "exp-date-mo",
  "cb-date-mois",
  "date-m",
] as const

export const CARD_EXP_YEAR_NAMES = [
  "exp-year",
  "cc-exp-year",
  "cc-year",
  "card-year",
  "cc-yr",
  "card-yr",
  "exp-yr",
  "card-exp-yr",
  "cc-exp-yr",
  "card-expiration-year",
  "expiration-year",
  "cc-yy",
  "cc-y",
  "card-yy",
  "card-y",
  "card-exp-yy",
  "cc-exp-yy",
  "exp-yy",
  "exp-y",
  "cc-yyyy",
  "card-yyyy",
  "card-exp-yyyy",
  "cc-exp-yyyy",
  "expire-year",
  "expire-yr",
  "expiry-year",
  "expiry-yr",
  "card-expire-year",
  "card-expire-yr",
  "card-expiry-year",
  "card-expiry-yr",
  "an-validite",
  "an-expiration",
  "annee-validite",
  "annee-expiration",
  "expiry-date-field-year",
  "expiration-date-year",
  "cb-date-ann",
  "expiration-date-yy",
  "expiration-date-yyyy",
  "validity-year",
  "exp-date-year",
  "date-y",
] as const

export const CARD_CVV_NAMES = [
  "cvv",
  "cvc",
  "cvv2",
  "cc-csc",
  "cc-cvv",
  "card-csc",
  "card-cvv",
  "cvd",
  "cid",
  "cvc2",
  "cnv",
  "cvn2",
  "cc-code",
  "card-code",
  "code-securite",
  "security-code",
  "crypto",
  "card-verif",
  "verification-code",
  "csc",
  "ccv",
] as const

export const CARD_BRAND_NAMES = [
  "cc-type",
  "card-type",
  "card-brand",
  "cc-brand",
  "cb-type",
] as const

export const IDENTITY_AUTOCOMPLETE_TOKENS = [
  "name",
  "honorific-prefix",
  "given-name",
  "additional-name",
  "family-name",
  "honorific-suffix",
  "nickname",
  "email",
  "organization",
  "street-address",
  "address-line1",
  "address-line2",
  "address-line3",
  "address-level1",
  "address-level2",
  "address-level3",
  "address-level4",
  "shipping",
  "billing",
  "country",
  "country-name",
  "postal-code",
  "tel",
  "tel-country-code",
  "tel-area-code",
  "tel-local",
  "tel-extension",
] as const

export const IDENTITY_FIELD_MATCHERS = {
  fullName: ["name", "full-name", "your-name", "fullname"],
  fullNameSubstring: ["full-name", "your-name", "fullname"],
  firstName: ["f-name", "first-name", "given-name", "first-n", "vorname"],
  lastName: ["l-name", "last-name", "s-name", "surname", "family-name", "family-n", "last-n", "nachname", "familienname"],
  email: ["email", "e-mail", "email-address"],
  phone: ["phone", "mobile", "mobile-phone", "tel", "telephone", "phone-number", "telefon", "telefonnummer", "mobil", "handy"],
  address: ["address", "street-address", "addr", "street", "mailing-addr", "billing-addr", "mail-addr", "bill-addr", "strasse", "adresse"],
  addressSubstring: ["mailing-addr", "billing-addr", "mail-addr", "bill-addr", "street-address"],
  postalCode: ["postal", "zip", "zip2", "zip-code", "postal-code", "post-code", "postcode", "address-zip", "address-postal", "address-postal-code", "address-zip-code", "plz", "postleitzahl"],
  city: ["city", "town", "address-level-2", "address-city", "address-town", "ort", "stadt", "wohnort"],
  state: ["state", "province", "provence", "address-level-1", "address-state", "address-province", "bundesland"],
  country: ["country", "country-code", "country-name", "address-country", "address-country-name", "address-country-code", "land"],
  company: ["company", "company-name", "organization", "organization-name", "firma"],
  idNumber: ["ssn", "national-id", "passport", "id-number", "tax-id", "license"],
} as const

export const ISO_STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA",
  colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA",
  kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO",
  montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH",
  oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC",
  "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT",
  virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
  "district of columbia": "DC",
  alberta: "AB", "british columbia": "BC", manitoba: "MB", "new brunswick": "NB",
  "newfoundland and labrador": "NL", "nova scotia": "NS", ontario: "ON",
  "prince edward island": "PE", quebec: "QC", saskatchewan: "SK",
}

export const ISO_COUNTRIES: Record<string, string> = {
  "united states": "US", usa: "US", "united states of america": "US",
  "united kingdom": "GB", uk: "GB", "great britain": "GB", england: "GB",
  canada: "CA", australia: "AU", germany: "DE", deutschland: "DE", france: "FR",
  spain: "ES", italy: "IT", netherlands: "NL", belgium: "BE", switzerland: "CH",
  austria: "AT", sweden: "SE", norway: "NO", denmark: "DK", finland: "FI",
  poland: "PL", ireland: "IE", portugal: "PT", japan: "JP", "south korea": "KR",
  china: "CN", india: "IN", brazil: "BR", mexico: "MX", "new zealand": "NZ",
  singapore: "SG", turkey: "TR", ukraine: "UA", czechia: "CZ", "czech republic": "CZ",
}
