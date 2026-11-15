/**
 * A small wireframe of each outer report design, so the choice is visual. Drawn with plain boxes (no images of
 * patients, no clinical content). Every thumbnail shows the same official letterhead structure: emblem circles
 * on the left and right and the two heading lines.
 */
const GREEN = "#1b8a45"; const BLUE = "#1a52a0"; const NAVY = "#0b2a5b"; const LIGHT = "#e8f0fb"; const MID = "#9db9e0"; const INK = "#222";

const Bar = ({ w = "100%", h = 3, c = "#bbb", m = "0 0 3px", r = 1 }) => <div style={{ width: w, height: h, background: c, margin: m, borderRadius: r }} />;
const Lines = ({ n = 4, c = "#ccc", zebra = null }) => <>{Array.from({ length: n }).map((_, i) => <div key={i} style={{ height: 5, margin: "0 0 2px", background: zebra && i % 2 ? zebra : "transparent", borderBottom: `1px solid ${c}` }} />)}</>;

const Letterhead = () => (
  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 3 }}>
    <div style={{ width: 13, height: 13, borderRadius: "50%", border: `2px solid ${GREEN}` }} />
    <div style={{ flex: 1, padding: "0 4px" }}><Bar w="70%" h={2} c={INK} m="0 auto 2px" /><Bar w="90%" h={4} c={INK} m="0 auto" /></div>
    <div style={{ width: 13, height: 13, borderRadius: "50%", border: `2px solid ${GREEN}` }} />
  </div>
);

const Body = ({ id }) => {
  switch (id) {
    case "blue-modern": return (<>
      <Bar h={1} c={MID} m="0 0 3px" /><Bar w="55%" h={7} c={BLUE} m="2px 0 4px" />
      <div style={{ display: "flex", gap: 4, marginBottom: 3 }}>{[0, 1, 2].map((i) => <div key={i} style={{ flex: 1 }}><Bar w="60%" h={2} c={BLUE} /><Bar h={3} c="#ddd" /></div>)}</div>
      <Bar w="30%" h={3} c={BLUE} m="2px 0 2px" /><div style={{ background: LIGHT, height: 5, marginBottom: 1 }} /><Lines n={5} c="#e5e9f2" />
    </>);
    case "blue-corporate": return (<>
      <Bar h={4} c={NAVY} m="0 0 3px" /><div style={{ background: NAVY, height: 8, marginBottom: 3 }} />
      <div style={{ background: LIGHT, padding: 2, marginBottom: 3 }}><Bar h={2} /><Bar h={2} /></div>
      <div style={{ background: NAVY, height: 5, marginBottom: 2 }} /><div style={{ background: NAVY, height: 5 }} /><Lines n={4} c={MID} zebra="#f3f6fd" />
    </>);
    case "blue-premium": return (<>
      <Bar h={2} c={NAVY} m="0 0 1px" /><Bar h={1} c={MID} m="0 0 3px" /><Bar w="50%" h={6} c={NAVY} m="0 auto 3px" />
      <div style={{ borderLeft: `3px solid ${NAVY}`, border: `1px solid ${MID}`, borderLeftWidth: 3, borderLeftColor: NAVY, padding: 2, marginBottom: 3 }}><Bar h={2} /><Bar h={2} /></div>
      <div style={{ background: LIGHT, height: 5 }} /><Lines n={5} c={MID} zebra="#f7f9fe" />
    </>);
    case "blue-clinical": return (<>
      <Bar h={2} c={BLUE} m="0 0 2px" /><Bar w="40%" h={4} c={NAVY} m="0 0 2px" />
      <div style={{ background: LIGHT, padding: 2, marginBottom: 2 }}>{[0, 1, 2].map((i) => <div key={i} style={{ display: "flex", gap: 2, marginBottom: 1 }}>{[0, 1, 2, 3].map((j) => <Bar key={j} w="25%" h={2} c="#bbb" m="0" />)}</div>)}</div>
      <div style={{ background: MID, height: 4 }} /><div style={{ background: "#fde4d0", height: 4, margin: "1px 0" }} /><Lines n={6} c="#e5e9f2" />
    </>);
    default: return (<>
      <Bar h={3} c={BLUE} m="0 0 3px" /><Bar w="45%" h={5} c={BLUE} m="0 auto 3px" />
      <div style={{ border: `1px solid ${BLUE}`, padding: 2, marginBottom: 3 }}><Bar h={2} /><Bar h={2} /></div>
      <div style={{ background: BLUE, height: 5 }} /><Lines n={5} c={MID} />
    </>);
  }
};

const footerStyle = (id) => {
  if (id === "blue-modern") return { borderTop: `1px solid ${BLUE}`, height: 0 };
  if (id === "blue-premium") return { borderTop: `2px double ${NAVY}`, height: 0 };
  if (id === "blue-corporate") return { background: NAVY, height: 7 };
  if (id === "blue-clinical") return { background: BLUE, height: 5 };
  return { background: BLUE, height: 7 };
};

/** @param {{ id: string, width?: number }} props */
export const ReportDesignThumb = ({ id, width = 96 }) => (
  <div aria-hidden="true" style={{ width, height: Math.round(width * 1.414), background: "#fff", border: "1px solid #cfd6e4", boxShadow: "0 1px 3px rgba(0,0,0,.12)", padding: 6, display: "flex", flexDirection: "column", justifyContent: "space-between", overflow: "hidden" }}>
    <div><Letterhead /><Body id={id} /></div>
    <div style={footerStyle(id)} />
  </div>
);
