import {readdir, stat} from "node:fs/promises";
import {join} from "node:path";

/* Whether an app carries machine learning models of its own: a folder under
   ml/ holding a predict.py or a train.py. Such an app needs Python, and the
   memory to load a model, at run time. */
const hasPythonModels = async (appDir : string) : Promise<boolean> => {
    const models = await readdir(join(appDir, "ml"), { withFileTypes: true }).catch(() => []);
    for (const model of models.filter(entry => entry.isDirectory())) {
        for (const script of ["predict.py", "train.py"]) {
            if (await stat(join(appDir, "ml", model.name, script)).then(() => true, () => false)) return true;
        }
    }
    return false;
};

export { hasPythonModels };
