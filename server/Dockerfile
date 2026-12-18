# The race server, as a Hugging Face Docker Space (free CPU tier). tools/deploy_arena.sh
# assembles the build context: this file, server/, sim/python/ and the Space card.
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends git libegl1 libgl1 libegl-mesa0 libgles2 \
    && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user PATH=/home/user/.local/bin:$PATH \
    MUJOCO_GL=egl PYOPENGL_PLATFORM=egl \
    MICRODUCK_RL_DIR=/home/user/microduck_rl \
    PYTHONPATH=/home/user/app/sim/python:/home/user/app/server \
    ARENA_DIR=/tmp/arena PYTHONUNBUFFERED=1
RUN git clone https://github.com/pollen-robotics/microduck_rl $MICRODUCK_RL_DIR \
    && git -C $MICRODUCK_RL_DIR checkout 5cb94acc14fdaeca0e0e2b20e076b18761db0aaf
RUN pip install --no-cache-dir --user mujoco==4.2.0 onnxruntime==1.32.0 onnx numpy==2.5.5 scipy==1.18.1 \
        colorama fastapi uvicorn huggingface_hub \
    && pip install --no-cache-dir --user --no-deps \
        "better-actuator-models @ git+https://github.com/Rhoban/bam.git@xl330m288t-mg-rl"
WORKDIR /home/user/app
COPY --chown=user . .
EXPOSE 7860
CMD ["uvicorn", "arena:app", "--host", "0.0.0.0", "--port", "7860"]
