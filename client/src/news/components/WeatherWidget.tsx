import { useEffect, useState } from 'react';
import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  Droplets,
  MapPin,
  Sun,
  Wind,
} from 'lucide-react';

interface WeatherCity {
  name: string;
  lat: number;
  lon: number;
}

const CITIES: WeatherCity[] = [
  { name: 'London', lat: 51.5072, lon: -0.1276 },
  { name: 'Dhaka', lat: 23.8103, lon: 90.4125 },
  { name: 'New York', lat: 40.7128, lon: -74.006 },
  { name: 'Dubai', lat: 25.2048, lon: 55.2708 },
  { name: 'Singapore', lat: 1.3521, lon: 103.8198 },
  { name: 'Tokyo', lat: 35.6762, lon: 139.6503 },
];

interface LiveWeather {
  tempC: number;
  windKmh: number;
  humidity: number;
  code: number;
}

function describeWeather(code: number): { label: string; Icon: typeof Sun } {
  if (code === 0) return { label: 'Clear Sky', Icon: Sun };
  if (code <= 3) return { label: 'Partly Cloudy', Icon: Cloud };
  if (code <= 48) return { label: 'Foggy', Icon: CloudFog };
  if (code <= 67 || (code >= 80 && code <= 82)) return { label: 'Rain', Icon: CloudRain };
  if (code <= 77 || code === 85 || code === 86) return { label: 'Snow', Icon: CloudSnow };
  return { label: 'Thunderstorm', Icon: CloudLightning };
}

export function WeatherWidget() {
  const [cityIndex, setCityIndex] = useState(0);
  const [weather, setWeather] = useState<LiveWeather | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const city = CITIES[cityIndex];

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);

    const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m`;
    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error('Weather unavailable');
        return res.json();
      })
      .then(
        (data: {
          current?: {
            temperature_2m?: number;
            relative_humidity_2m?: number;
            weather_code?: number;
            wind_speed_10m?: number;
          };
        }) => {
          if (!active || !data.current) return;
          setWeather({
            tempC: Math.round(data.current.temperature_2m ?? 0),
            humidity: Math.round(data.current.relative_humidity_2m ?? 0),
            windKmh: Math.round(data.current.wind_speed_10m ?? 0),
            code: data.current.weather_code ?? 0,
          });
          setLoading(false);
        },
      )
      .catch(() => {
        if (active) {
          setError(true);
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [city.lat, city.lon]);

  const info = describeWeather(weather?.code ?? 1);
  const WeatherIcon = info.Icon;

  return (
    <div className="border border-rule bg-white p-5">
      <div className="mb-3 flex items-center justify-between border-b-2 border-bulletin pb-2">
        <div className="flex items-center gap-1.5 text-xs font-bold tracking-[0.06em] text-bulletin">
          <Sun className="h-3.5 w-3.5" />
          <span>WORLD WEATHER</span>
        </div>
        <select
          value={cityIndex}
          onChange={(e) => setCityIndex(Number(e.target.value))}
          aria-label="Select city weather"
          className="cursor-pointer border border-rule bg-paper-soft px-2 py-1 text-[11px] font-semibold text-ink focus:border-bulletin focus:outline-none"
        >
          {CITIES.map((c, idx) => (
            <option key={c.name} value={idx}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <p className="py-5 text-center text-xs text-ink-muted">Loading live forecast…</p>
      ) : error || !weather ? (
        <p className="py-5 text-center text-xs text-ink-muted">
          Live weather is temporarily unavailable for {city.name}.
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center border border-bulletin-rule bg-bulletin-tint text-bulletin">
                <WeatherIcon className="h-6 w-6" />
              </div>
              <div>
                <div className="font-display text-3xl font-bold leading-none text-ink tabular-nums">
                  {weather.tempC}°C
                </div>
                <div className="mt-1 text-xs font-medium text-ink-secondary">{info.label}</div>
              </div>
            </div>
            <div className="text-right">
              <div className="inline-flex items-center gap-1 text-xs font-bold text-ink">
                <MapPin className="h-3.5 w-3.5 text-bulletin" />
                {city.name}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 border-t border-rule pt-3 text-xs text-ink-muted tabular-nums">
            <div className="inline-flex items-center gap-1.5">
              <Droplets className="h-3.5 w-3.5 text-bulletin" />
              <span>Humidity {weather.humidity}%</span>
            </div>
            <div className="inline-flex items-center justify-end gap-1.5">
              <Wind className="h-3.5 w-3.5 text-bulletin" />
              <span>Wind {weather.windKmh} km/h</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
