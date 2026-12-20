import { FuelIcon, ServiceIcon } from "../design/icons";
import { t } from "../i18n/strings";
import { navigate, pathForView } from "../router";

export function DriveHeader(
  { name, odometer, unit }: { name: string; odometer: number | null; unit: string },
) {
  return (
    <section className="drive">
      <h2>{name}</h2>
      <div className="mileage">
        {odometer === null ? "—" : odometer.toLocaleString()} <small>{unit}</small>
      </div>
      <div className="shortcuts">
        <button type="button" onClick={() => navigate(pathForView("fuel"))}>
          <FuelIcon size={18} />
          {t("quickFuel")}
        </button>
        <button type="button" onClick={() => navigate(pathForView("service"))}>
          <ServiceIcon size={18} />
          {t("quickService")}
        </button>
      </div>
    </section>
  );
}
