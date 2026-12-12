# Progress: PDF determinism

- root cause: Skia numbers tag-tree ids by accessibility-node creation order (load timing); postprocess ranked by those numbers, so two table headers could swap node00000001/2. Reproduced by holding asset responses (8 of 18 renders differed); fix ranks by structure-tree order and rewrites the one-leaf IDTree in key order: 6b7d0a6
