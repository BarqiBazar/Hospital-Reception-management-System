import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Header } from "./pages/index.js";

const Layout = () => {
    const location = useLocation();

    // Elevate the sticky navbar (stronger background + shadow) once the page is scrolled.
    const [scrolled, setScrolled] = useState(false);
    useEffect(() => {
        const onScroll = () => setScrolled(window.scrollY > 4);
        onScroll();
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => window.removeEventListener('scroll', onScroll);
    }, []);

    // On navigation: jump back to the top so each page opens from its start (with the sticky navbar).
    useEffect(() => { window.scrollTo({ top: 0, left: 0 }); }, [location.pathname]);

    return (
        <div className="px-3 md:px-5 pb-8" style={{ minHeight: "100vh" }}>
            {/* Sticky top navigation — stays pinned while scrolling. The blurred full-bleed band masks
                content passing under the floating navbar's rounded edges; z-50 keeps dropdowns above content. */}
            <div className={`sticky top-0 z-50 -mx-3 md:-mx-5 px-3 md:px-5 pt-3 pb-2 hms-sticky-nav${scrolled ? " hms-sticky-nav--scrolled" : ""}`}>
                <Header />
            </div>

            {/* Main content — keyed by path so the fade/slide-in replays on every navigation. */}
            <div key={location.pathname} className="w-full hms-page relative pt-3" style={{ zIndex: 0 }}>
                <Outlet />
            </div>
        </div>
    );
};

export default Layout;
