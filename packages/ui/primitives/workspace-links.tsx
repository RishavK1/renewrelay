"use client";
import {createContext,useContext,type ComponentProps,type ReactNode} from "react";
import Link from "next/link";
const Scope=createContext('');
/** Empty scope keeps standalone previews intact; live containers supply a trusted workspace path. */
export function WorkspaceLinkScope({base,children}:{base:string;children:ReactNode}){return <Scope.Provider value={base}>{children}</Scope.Provider>;}
export function WorkspaceLink({href,...props}:ComponentProps<typeof Link>){const base=useContext(Scope);const scoped=typeof href==='string'&&/^\/(settings|renewals|clients|team)(\/|$)/.test(href)?base+href:href;return <Link {...props} href={scoped}/>;}
