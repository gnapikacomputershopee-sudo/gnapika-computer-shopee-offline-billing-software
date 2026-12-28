import { NextResponse } from 'next/server';
export function POST() {
    return NextResponse.json({ error: 'Create the first owner using the server setup script.' }, { status: 410 });
}
