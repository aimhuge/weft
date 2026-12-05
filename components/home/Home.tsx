import { platformLinks, downloadLink } from "@/lib/home";
import { CLOSING, DESKTOP_HERO } from "@/lib/home-desktop";
import { latestRelease } from "@/lib/home-release";
import { HERO } from "@/lib/home-story";
import { testflightPublicUrl } from "@/lib/testflight";
import Anywhere from "./Anywhere";
import Apps from "./Apps";
import CardDemo from "./CardDemo";
import DesktopScene from "./DesktopScene";
import Downloads from "./Downloads";
import FaqTeaser from "./FaqTeaser";
import { HomeFooter, HomeNav } from "./HomeChrome";
import MiniBoard from "./MiniBoard";
import OpenSource from "./OpenSource";
import Plans from "./Plans";
import Tour from "./Tour";
import Why from "./Why";
import WorkspaceDemo from "./WorkspaceDemo";
import "./home.css";
import "./story.css";

// The homepage loads as a server component. Only the hands-on example needs client state.
export default async function Home() {
  const release = await latestRelease();
  const download = downloadLink(release, "plans");
  const testflight = testflightPublicUrl();
  return (
    <div className="wz-root">
      <HomeNav />

      <header className="wz-top">
        <div className="wz-wrap wz-heroInner">
          <p className="wz-eyebrow wz-rise">{DESKTOP_HERO.eyebrow}</p>
          <h1 className="wz-h1 wz-rise">
            {DESKTOP_HERO.title}
            <br /> <em>{DESKTOP_HERO.titleEm}</em>
          </h1>
          <p className="wz-lede wz-rise wz-d1">{DESKTOP_HERO.lede}</p>
          <Downloads links={platformLinks(release, testflight, "hero")} />
          <p className="wz-note wz-rise wz-d2">{HERO.note}</p>
        </div>
        <div className="wz-wrap wz-rise wz-d3">
          <WorkspaceDemo />
        </div>
      </header>

      <MiniBoard />

      <section className="wz-wrap wz-turns" aria-labelledby="wz-turnsTitle">
        <div className="wz-secHead">
          <h2 id="wz-turnsTitle" className="wz-h2">
            How a card uses <em>your tools.</em>
          </h2>
          <p className="wz-secLede">To test a checkout, the agent requests a key by name. You approve the fill, Weft supplies the value, and the agent can try the payment on a simulator.</p>
        </div>
        <DesktopScene />
        <details className="wz-buildWalkthrough">
          <summary>See how a coding card goes from plan to review</summary>
          <CardDemo />
        </details>
      </section>

      <Apps />

      <Why />

      <Anywhere />

      <Tour />

      <OpenSource />

      <Plans download={{ label: download.label, href: download.href }} />

      <FaqTeaser />

      <section className="wz-wrap wz-closing" aria-labelledby="wz-closingTitle">
        <h2 id="wz-closingTitle" className="wz-h2">
          {CLOSING.title} <em>{CLOSING.titleEm}</em>
        </h2>
        <Downloads links={platformLinks(release, testflight, "closing")} />
      </section>

      <HomeFooter />
    </div>
  );
}
