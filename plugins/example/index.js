// The entry script runs in a worker and never receives a filesystem handle.
spark.commands.register("Insert date", () => {
  const date = new Date().toISOString().slice(0, 10);
  spark.editor.insert(date);
});
