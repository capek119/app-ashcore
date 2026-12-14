// Collect exactly the ten named exports. Capture in memory, never upload.
export async function compileReviewPack(xlsx, files) {
  if (files.length !== 10 || new Set(files.map(([name]) => name)).size !== 10 ||
      files.some(([name, blob]) => !/^[\w.-]{1,240}$/.test(name) || !blob?.size)) {
    throw Error('Not all ten review files were generated. Export them individually to identify the missing file.');
  }
  const archive = xlsx.CFB.utils.cfb_new();
  for (const [name, blob] of files) {
    xlsx.CFB.utils.cfb_add(archive, name, new Uint8Array(await blob.arrayBuffer()));
  }
  const zip = xlsx.CFB.write(archive, {fileType:'zip', type:'array'});
  return new Blob([zip], {type:'application/zip'});
}
