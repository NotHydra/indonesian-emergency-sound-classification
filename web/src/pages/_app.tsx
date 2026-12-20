"use client";

import "@fortawesome/fontawesome-free/css/all.css";
import "bulma/css/bulma.css";
import "driver.js/dist/driver.css";
import "@/styles/css/main.css";
import "@/components/guided-tour/guided-tour.css";
import { AppProps } from "next/app";

export default function App({ Component, pageProps }: AppProps): JSX.Element {
    return (
        <>
            <Component {...pageProps} />
        </>
    );
}
