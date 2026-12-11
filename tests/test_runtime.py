from importlib import import_module
from muna import Dtype, Parameter, Signature
from numpy import array, float32, full, nan, ones, zeros as array_zeros
from numpy.testing import assert_array_equal
from pathlib import Path
from PIL.Image import new
from sys import modules
from torch import float32 as tensor_float32, tensor, zeros
from torch.testing import assert_close
from types import ModuleType, SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

package = ModuleType("comfy_muna_execution_test")
package.__path__ = [str(Path(__file__).resolve().parents[1] / "src")]
modules[package.__name__] = package
runtime = import_module(f"{package.__name__}.runtime")
values = import_module(f"{package.__name__}.values")


class RuntimeTest(IsolatedAsyncioTestCase):
    def setUp(self):
        self.nodes = SimpleNamespace(NODE_CLASS_MAPPINGS={})
        self.signature = Signature(
            inputs=[Parameter(name="images", dtype=Dtype.image_list),
                    Parameter(name="prompt", dtype=Dtype.string, optional=True)],
            outputs=[Parameter(name="output0", dtype=Dtype.image_list)],
        )
        self.connection = {"access_key": "private-test-key"}
        self.credentials = SimpleNamespace(read_user=lambda user: self.connection)

    def node(self):
        with patch.dict(modules, nodes=self.nodes):
            name = runtime.register_model("@tester/images", self.signature, self.credentials, "default")
        return self.nodes.NODE_CLASS_MAPPINGS[name]()

    async def test_remote_prediction_preserves_batch_and_alpha_and_omits_defaults(self):
        image = new("RGBA", (8, 6), (255, 0, 128, 80))
        prediction = SimpleNamespace(error=None, results=[[image, image]])
        with patch.object(runtime, "MunaClient") as factory:
            factory.return_value.predictions.create.return_value = prediction
            node = self.node()
            output, = await node.execute(model="@tester/images", images=zeros((2, 6, 8, 3)))
            call = factory.return_value.predictions.create.call_args
            self.assertEqual(call.args, ("@tester/images",))
            self.assertEqual(call.kwargs["acceleration"], "remote_auto")
            self.assertNotIn("prompt", call.kwargs["inputs"])
            self.assertEqual(len(call.kwargs["inputs"]["images"]), 2)
            self.assertEqual(output.shape, (2, 6, 8, 4))
            self.assertAlmostEqual(output[0, 0, 0, 3].item(), 80 / 255)
            self.assertEqual(node.RETURN_TYPES, ("IMAGE",))
            self.assertIn("images", node.INPUT_TYPES()["required"])
            self.assertIn("prompt", node.INPUT_TYPES()["optional"])

    async def test_replaced_and_removed_credentials_take_effect_for_queued_nodes(self):
        node = self.node()
        self.connection = {}
        with patch.object(runtime, "MunaClient") as factory:
            with self.assertRaisesRegex(ValueError, "Connect your account"):
                await node.execute(model="@tester/images", images=zeros((1, 2, 2, 3)))
            factory.assert_not_called()
        self.connection = {"access_key": "replacement-key"}
        with patch.object(runtime, "MunaClient") as factory:
            factory.return_value.predictions.create.return_value = SimpleNamespace(error="Predictor failed", results=None)
            with self.assertRaisesRegex(RuntimeError, "Predictor failed"):
                await node.execute(model="@tester/images", images=zeros((1, 2, 2, 3)))
            self.assertEqual(factory.call_args.kwargs["access_key"], "replacement-key")

    async def test_depth_outputs_are_normalized_image_batches(self):
        self.signature.outputs = [Parameter(name="depth", dtype=Dtype.array_list, denotation="depth_map")]
        depth = array([[-2, 0], [2, 6]], dtype=float32)
        original = depth.copy()
        with patch.object(runtime, "MunaClient") as factory:
            factory.return_value.predictions.create.return_value = SimpleNamespace(
                error=None, results=[[depth, full((2, 2), 7)]])
            node = self.node()
            output, = await node.execute(model="@tester/images", images=zeros((1, 2, 2, 3)))
        self.assertEqual(node.RETURN_TYPES, ("IMAGE",))
        self.assertEqual(output.shape, (2, 2, 2, 3))
        self.assertEqual(output.dtype, tensor_float32)
        assert_close(output[0, :, :, 0], tensor([[0, 0.25], [0.5, 1]]))
        assert_close(output[..., 0], output[..., 2])
        self.assertEqual(output[1].count_nonzero().item(), 0)
        assert_array_equal(depth, original)

    def test_single_depth_map_and_invalid_batches(self):
        parameter = Parameter(name="depth", dtype=Dtype.float32, denotation="depth_map")
        self.assertEqual(values.output_value(ones((2, 3)), parameter).shape, (1, 2, 3, 3))
        parameter.dtype = Dtype.array_list
        for maps in ([], [ones(3)], [full((2, 2), nan)]):
            with self.assertRaisesRegex(ValueError, "finite 2D"):
                values.output_value(maps, parameter)
        with self.assertRaisesRegex(ValueError, "same dimensions"):
            values.output_value([ones((2, 2)), ones((3, 3))], parameter)

    async def test_multiple_outputs_follow_signature_order_and_changed_schemas_fail(self):
        self.signature.outputs = [Parameter(name="score", dtype=Dtype.float32), Parameter(name="label", dtype=Dtype.string)]
        node = self.node()
        with patch.object(runtime, "MunaClient") as factory:
            result = SimpleNamespace(error=None, results=[array(0.75, dtype=float32), "cat"])
            factory.return_value.predictions.create.return_value = result
            self.assertEqual(await node.execute(model="@tester/images", images=zeros((1, 2, 2, 3))), (0.75, "cat"))
            result.results = ["different schema"]
            with self.assertRaisesRegex(ValueError, "outputs changed"):
                await node.execute(model="@tester/images", images=zeros((1, 2, 2, 3)))

    def test_audio_shape_and_sample_rate_and_single_image_validation(self):
        audio = {"waveform": zeros((1, 2, 100)), "sample_rate": 16000}
        parameter = Parameter(name="audio", dtype=Dtype.float32, denotation="audio", sample_rate=16000)
        self.assertEqual(values.input_value(audio, parameter).shape, (100,))
        self.assertEqual(values.output_value(array_zeros(100), parameter)["waveform"].shape, (1, 1, 100))
        audio["sample_rate"] = 48000
        with self.assertRaisesRegex(ValueError, "Resample"):
            values.input_value(audio, parameter)
        with self.assertRaisesRegex(ValueError, "one image"):
            values.input_value(zeros((2, 2, 2, 3)), Parameter(name="image", dtype=Dtype.image))
