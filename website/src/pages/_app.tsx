"use client";

import "@fortawesome/fontawesome-free/css/all.css";
import "bulma/css/bulma.css";
import "@/styles/css/main.css";
import { AppProps } from "next/app";

export default function App({ Component, pageProps }: AppProps): JSX.Element {
    return (
        <>
            <Component {...pageProps} />
        </>
    );
}
