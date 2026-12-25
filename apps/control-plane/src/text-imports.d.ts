// Bun text imports (`with { type: 'text' }`) of the guest page files.
declare module '*.html' {
    const text: string;
    export default text;
}
declare module '*.css' {
    const text: string;
    export default text;
}
declare module '*.js' {
    const text: string;
    export default text;
}
