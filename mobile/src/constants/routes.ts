export interface DeliveryRouteOption {
  id: string;
  english: string;
  sinhala: string;
  value: string;
}

export const CUSTOM_ROUTE_VALUE = "__CUSTOM_ROUTE__";

export const OFFICIAL_DELIVERY_ROUTES: DeliveryRouteOption[] = [
  {
    id: "pulmoddai",
    english: "Pulmoddai",
    sinhala: "පුල්මුඩේ",
    value: "Pulmoddai (පුල්මුඩේ)"
  },
  {
    id: "weli-oya",
    english: "Weli Oya",
    sinhala: "වැලිඔය",
    value: "Weli Oya (වැලිඔය)"
  },
  {
    id: "sripura-jayanthiya",
    english: "Sripura / Jayanthiya",
    sinhala: "ශ්රීපුර / ජයන්තිය",
    value: "Sripura / Jayanthiya (ශ්රීපුර / ජයන්තිය)"
  },
  {
    id: "d10-5-kanuwa",
    english: "D10 - 5 Kanuwa",
    sinhala: "D10 - 5 කණුව",
    value: "D10 - 5 Kanuwa (D10 - 5 කණුව)"
  },
  {
    id: "padaviya-parakramapura",
    english: "Padaviya / Parakramapura",
    sinhala: "පදවිය / පරාක්රමපුර",
    value: "Padaviya / Parakramapura (පදවිය / පරාක්රමපුර)"
  },
  {
    id: "weherathanna-bogaswewa",
    english: "Weherathanna / Bogaswewa",
    sinhala: "වෙහෙරතැන්න / බෝගස්වැව",
    value: "Weherathanna / Bogaswewa (වෙහෙරතැන්න / බෝගස්වැව)"
  }
];

export const CUSTOM_ROUTE_OPTION: DeliveryRouteOption = {
  id: "custom",
  english: "Other / Custom Route",
  sinhala: "වෙනත් මාර්ගයක්",
  value: CUSTOM_ROUTE_VALUE
};

export const OFFICIAL_ROUTE_VALUES: string[] = OFFICIAL_DELIVERY_ROUTES.map(
  (route) => route.value
);

export const isOfficialRoute = (route?: string | null): boolean => {
  if (!route) return false;
  const trimmed = route.trim();
  return OFFICIAL_ROUTE_VALUES.includes(trimmed);
};

