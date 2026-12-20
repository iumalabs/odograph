import { t } from "../i18n/strings";
import { APP_VERSION } from "../version";

const repository = "https://github.com/iumalabs/odograph";
const tag = `v${APP_VERSION}`;

export function AppFooter() {
  return (
    <footer className="app-footer">
      <div className="footer-brand">
        <span>© {new Date().getFullYear()} {t("appTitle")}</span>
        <a
          className="footer-version"
          href={`${repository}/releases/tag/${tag}`}
          title={t("footerRelease")}
          target="_blank"
          rel="noopener noreferrer"
        >
          {tag}
        </a>
      </div>
      <div className="footer-links">
        <a href={`${repository}/blob/${tag}/LICENSE`} target="_blank" rel="noopener noreferrer">
          AGPL-3.0
        </a>
        <a href={`${repository}/tree/${tag}`} target="_blank" rel="noopener noreferrer">
          {t("footerSource")}
        </a>
        <a href={`${repository}/issues/new`} target="_blank" rel="noopener noreferrer">
          {t("footerIssue")} <span aria-hidden="true">↗</span>
        </a>
      </div>
    </footer>
  );
}
